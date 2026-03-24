import { API_ENDPOINT } from '../config.js';

const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB
const DEFAULT_PARALLEL_UPLOADS = 3;
const DEFAULT_MIME = 'video/mp4';

function stripStrongQuotes(value) {
  if (!value) return value;
  return value.replace(/^\"+|\"+$/g, '');
}

/**
 * Converts a data URL chunk into a Blob.
 */
function dataUrlToBlob(dataUrl, fallbackMime = DEFAULT_MIME) {
  if (!dataUrl || typeof dataUrl !== 'string') {
    throw new Error('Invalid data URL chunk');
  }

  const marker = ';base64,';
  const markerIndex = dataUrl.indexOf(marker);
  const base64Payload = markerIndex >= 0
    ? dataUrl.slice(markerIndex + marker.length)
    : (dataUrl.includes(',') ? dataUrl.slice(dataUrl.lastIndexOf(',') + 1) : dataUrl);
  const detectedMime = dataUrl.startsWith('data:')
    ? (dataUrl.match(/^data:([^;]+)/) || [])[1]
    : null;

  const byteCharacters = atob(base64Payload);
  const byteArrays = [];
  for (let offset = 0; offset < byteCharacters.length; offset += 1024) {
    const slice = byteCharacters.slice(offset, offset + 1024);
    const byteNumbers = new Array(slice.length);
    for (let i = 0; i < slice.length; i += 1) {
      byteNumbers[i] = slice.charCodeAt(i);
    }
    byteArrays.push(new Uint8Array(byteNumbers));
  }

  return new Blob(byteArrays, { type: detectedMime || fallbackMime });
}

/**
 * Small helper for JSON POST endpoints used by multipart flow.
 */
async function postJson(path, body) {
  const response = await fetch(`https://${API_ENDPOINT}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body)
  });

  let parsed = null;
  let rawText = '';
  try {
    parsed = await response.json();
  } catch (_) {
    try {
      rawText = await response.text();
    } catch (__) {
      rawText = '';
    }
    parsed = null;
  }

  if (!response.ok) {
    const details =
      parsed?.error ||
      parsed?.message ||
      parsed?.errors?.[0]?.message ||
      rawText ||
      `HTTP ${response.status}`;
    throw new Error(`${path} failed (${response.status}): ${details}`);
  }

  return parsed || {};
}

async function uploadSinglePart(presignedUrl, partBlob) {
  const putResponse = await fetch(presignedUrl, {
    method: 'PUT',
    body: partBlob
  });

  if (!putResponse.ok) {
    throw new Error(`Part upload failed with HTTP ${putResponse.status}`);
  }

  console.log("putResponse", putResponse);

  const rawEtag = putResponse.headers.get('etag') || putResponse.headers.get('ETag');
  if (!rawEtag) {
    throw new Error('S3 upload succeeded but ETag was missing from response headers');
  }

  return stripStrongQuotes(rawEtag);
}

function buildDefaultFileName(contentType) {
  const ext = contentType && contentType.includes('mp4') ? 'mp4' : 'bin';
  return `recording_${Date.now()}.${ext}`;
}

/**
 * Upload recording to S3 multipart by reading data URL chunks from a provider.
 *
 * Backend provides all presigned URLs upfront in the initiate response.
 *
 * options:
 * - videoId: string (UUID for the video)
 * - fileSize: number
 * - contentType: string
 * - filename: string
 * - chunkSize: number
 * - parallelUploads: number
 * - readChunkDataUrl(start, end): Promise<string>
 * - onProgress({ partNumber, totalParts, uploadedBytes, totalBytes })
 */
export async function uploadRecordingMultipartFromProvider(options = {}) {
  const fileSize = options.fileSize;
  const videoId = options.videoId;

  if (!fileSize || fileSize <= 0) {
    throw new Error('Invalid file size for streamed upload');
  }
  if (!videoId) {
    throw new Error('videoId (UUID) is required');
  }

  const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const parallelUploads = Math.max(1, Math.floor(options.parallelUploads || DEFAULT_PARALLEL_UPLOADS));
  const contentType = options.contentType || DEFAULT_MIME;
  const filename = options.filename || buildDefaultFileName(contentType);
  const readChunkDataUrl = options.readChunkDataUrl;

  if (typeof readChunkDataUrl !== 'function') {
    throw new Error('readChunkDataUrl callback is required for streamed upload');
  }

  const totalParts = Math.max(1, Math.ceil(fileSize / chunkSize));

  // Step 1: Initiate multipart upload and get all presigned URLs upfront
  const initResponse = await postJson(`/api/videos/${videoId}/multipart/initiate`, {
    // filename,
    fileSize,
    contentType: "video/mp4",
    // totalParts
  });

  console.log("initResponse", initResponse);

  const uploadId = initResponse.uploadId || initResponse.data?.uploadId;
  const key = initResponse.key || initResponse.data?.key || null;
  const presignedParts = initResponse.presignedParts || initResponse.data?.presignedParts || [];

  if (!uploadId || !presignedParts || presignedParts.length === 0) {
    throw new Error('Initiate response missing uploadId or presignedParts array');
  }
  if (presignedParts.length < totalParts) {
    throw new Error(`Initiate response returned ${presignedParts.length} presigned parts, expected ${totalParts}`);
  }

  const uploadedParts = [];
  let nextPartNumber = 1;
  let uploadedBytes = 0;

  // Helper: upload a single part using the presigned URL from initiate response
  async function uploadPart(partNumber) {
    const start = (partNumber - 1) * chunkSize;
    const end = Math.min(start + chunkSize, fileSize);

    // Read chunk from page memory
    const dataUrl = await readChunkDataUrl(start, end);
    if (!dataUrl) {
      throw new Error(`Failed to read recording slice for part ${partNumber}`);
    }

    // Convert data URL to Blob
    const partBlob = dataUrlToBlob(dataUrl, contentType);

    // Get presigned URL for this part (provided upfront by backend in initiate response)
    const presignedUrl = presignedParts[partNumber - 1]?.url;
    if (!presignedUrl) {
      throw new Error(`Missing presigned URL for part ${partNumber}`);
    }

    // Upload to S3 using presigned URL
    const etag = await uploadSinglePart(presignedUrl, partBlob);
    uploadedParts.push({ partNumber, ETag: etag });
    uploadedBytes += (end - start);

    // Progress callback for UI updates
    if (typeof options.onProgress === 'function') {
      options.onProgress({
        partNumber,
        totalParts,
        uploadedBytes,
        totalBytes: fileSize
      });
    }
  }

  const workerCount = Math.min(parallelUploads, totalParts);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const partNumber = nextPartNumber;
      nextPartNumber += 1;
      if (partNumber > totalParts) {
        return;
      }
      await uploadPart(partNumber);
    }
  });

  // Step 2: Wait for all workers to finish uploading parts
  try {
    await Promise.all(workers);
  } catch (error) {
    // Step 3a: If upload fails, call abort to clean up on backend
    try {
      await postJson(`/api/videos/${videoId}/multipart/abort`, { uploadId });
    } catch (_) {
      // Ignore abort errors — focus on reporting the upload error
    }
    throw error;
  }

  // Sort parts by number before completing
  uploadedParts.sort((a, b) => a.partNumber - b.partNumber);

  // Step 3b: Complete multipart upload
  const completeResponse = await postJson(`/api/videos/${videoId}/multipart/complete`, {
    uploadId,
    parts: uploadedParts,
    fileSize,
    contentType,
    filename
  });

  // Return upload result with file URL from backend
  return {
    success: true,
    uploadId,
    key,
    parts: uploadedParts,
    fileSize,
    fileType: contentType,
    fileUrl:
      completeResponse.fileUrl ||
      completeResponse.url ||
      completeResponse.data?.fileUrl ||
      completeResponse.data?.url ||
      null
  };
}
