// Prints a fresh VAPID key pair for Web Push and the commands that store it as Worker secrets.
// Usage: node gen-vapid.mjs   (Node 18+; nothing is written to disk)
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const b64u = b => Buffer.from(b).toString('base64url');
const pub = b64u(await crypto.subtle.exportKey('raw', publicKey));   // 65 bytes, uncompressed point
const priv = (await crypto.subtle.exportKey('jwk', privateKey)).d;    // 32 bytes, base64url
console.log(`VAPID_PUBLIC=${pub}
VAPID_PRIVATE=${priv}
VAPID_SUBJECT=https://nierobie.pl/fantasy-dart/

# Production (run in fantasy-dart/, paste the value when asked):
npx wrangler secret put VAPID_PUBLIC     # ${pub}
npx wrangler secret put VAPID_PRIVATE    # (the private value above)
npx wrangler secret put VAPID_SUBJECT    # https://nierobie.pl/fantasy-dart/

# Local dev: append the three VAPID_* lines above to fantasy-dart/.dev.vars (git-ignored).
# Keep the same pair forever: changing it invalidates every existing subscription.`);
