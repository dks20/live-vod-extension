// js/utils/dns.js
// DNS helpers via Google's DNS-over-HTTPS API.
// No Chrome APIs, no background state — pure fetch utilities.

// ------------------------------------------------------------------
// Fast direct A-record lookup. Works for most simple hostnames.
// ------------------------------------------------------------------
export async function fastIPv4(host) {
    const res = await fetch(`https://dns.google/resolve?name=${host}&type=A`);
    const data = await res.json();
    const record = data.Answer?.find(a => a.type === 1);
    return record ? record.data : null;
}

// ------------------------------------------------------------------
// Recursive A-record lookup that follows CNAME chains.
// Fallback for CDN-hosted domains that return CNAMEs first.
// ------------------------------------------------------------------
export async function recursiveIPv4(host) {
    async function resolve(h) {
        const res = await fetch(`https://dns.google/resolve?name=${h}&type=A`);
        const data = await res.json();
        if (!data.Answer) return null;
        for (const ans of data.Answer) {
            if (ans.type === 1) return ans.data;                          // A record
            if (ans.type === 5) return resolve(ans.data.replace(/\.$/, '')); // CNAME → recurse
        }
        return null;
    }
    return resolve(host);
}
