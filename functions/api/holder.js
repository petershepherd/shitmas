// Red Candle Run: wallet link and holder tiers (Cloudflare Pages Function, D1, a Solana RPC).
//   GET  /api/holder?id=<playerId>[&fresh=1]          -> { enabled, linked, wallet, amount, tier, tiers, supply }
//   GET  /api/holder?id=<playerId>&wallet=<address>   -> { enabled, message, ts }   the text that wallet has to sign
//   POST /api/holder { id, wallet, ts, sig }          -> links the wallet once the signature checks out, returns the tier
//   POST /api/holder { id, unlink: true }             -> removes the link
// The wallet only ever signs a plain message: no transaction is built, sent or requested anywhere in this project.
// The balance is read on the server from the RPC, so a tier cannot be claimed without holding the tokens.
// Rewards are cosmetic. The RPC key lives in the HELIUS_API_KEY secret and never reaches the browser.
import { cors, json, DEFAULT_MINT, TOKEN_SUPPLY, HOLDER_FRESH_MS, holderTiers, holderTier } from '../../server/lib.js';

const SIGN_WINDOW_MS = 10 * 60000;   // a signed message is accepted for 10 minutes
const POST_GAP_MS = 1500;
const PER_WALLET = 3;                // one wallet can back this many players (phone, computer, wallet browser)

const cleanId = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v)) ? v : null;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58decode(text) {
  let n = 0n;
  for (const ch of text) { const i = B58.indexOf(ch); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  for (const ch of text) { if (ch === '1') bytes.unshift(0); else break; }
  return new Uint8Array(bytes);
}
// a Solana address is 32 bytes of ed25519 public key in base58
function walletKey(v) {
  if (typeof v !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return null;
  const key = b58decode(v);
  return key && key.length === 32 ? key : null;
}
function b64decode(v) {
  if (typeof v !== 'string' || v.length > 200 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
  try { const bin = atob(v); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; } catch (e) { return null; }
}
const short = w => w.slice(0, 4) + '...' + w.slice(-4);
const siteHost = (env, request) => { try { return new URL(env.ALLOW_ORIGIN || request.url).host; } catch (e) { return new URL(request.url).host; } };

function linkMessage(host, wallet, id, ts) {
  return 'Red Candle Run: link this wallet to my player.\n\n'
    + 'This only proves the wallet is yours. It is not a transaction, it costs nothing and it cannot move funds.\n\n'
    + 'Site: ' + host + '\nWallet: ' + wallet + '\nPlayer: ' + id + '\nIssued: ' + new Date(ts).toISOString();
}

async function verify(publicKey, signature, message) {
  for (const alg of [{ name: 'Ed25519' }, { name: 'NODE-ED25519', namedCurve: 'NODE-ED25519' }]) {
    let key;
    try { key = await crypto.subtle.importKey('raw', publicKey, alg, false, ['verify']); } catch (e) { continue; }
    return crypto.subtle.verify(alg, key, signature, message);
  }
  throw new Error('ed25519 not available');
}

const rpcUrl = env => env.SOLANA_RPC_URL || (env.HELIUS_API_KEY ? 'https://mainnet.helius-rpc.com/?api-key=' + encodeURIComponent(env.HELIUS_API_KEY) : '');
// whole tokens of the game's mint held by a wallet, across all of its token accounts
async function balance(env, wallet) {
  const res = await fetch(rpcUrl(env), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 'rcr', method: 'getTokenAccountsByOwner',
      params: [wallet, { mint: env.TOKEN_MINT || DEFAULT_MINT }, { encoding: 'jsonParsed', commitment: 'confirmed' }] }),
  });
  if (!res.ok) throw new Error('rpc http ' + res.status);
  const data = await res.json();
  if (!data || data.error || !data.result || !Array.isArray(data.result.value)) throw new Error('rpc answer');
  let sum = 0;
  for (const acc of data.result.value) {
    const t = acc && acc.account && acc.account.data && acc.account.data.parsed && acc.account.data.parsed.info && acc.account.data.parsed.info.tokenAmount;
    if (t) sum += Number(t.uiAmountString !== undefined ? t.uiAmountString : t.uiAmount) || 0;
  }
  return sum;
}
const tierList = env => holderTiers(env).map((min, i) => ({ tier: i + 1, min, pct: min / TOKEN_SUPPLY * 100 }));
const view = (env, row) => ({
  enabled: true, linked: !!row, wallet: row ? short(row.wallet) : '', amount: row ? row.amount : 0, tier: row ? row.tier : 0,
  checked: row ? row.at : 0, tiers: tierList(env), supply: TOKEN_SUPPLY,
});
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestOptions({ env }) {
  return new Response(null, { status: 204, headers: cors(env) });
}

export async function onRequestGet({ env, request }) {
  const headers = cors(env);
  try {
    if (!rpcUrl(env)) return json({ enabled: false }, 200, headers);        // no RPC configured: the game hides the wallet button
    const url = new URL(request.url), now = Date.now();
    const id = cleanId(url.searchParams.get('id'));
    if (!id) return json({ error: 'bad_id' }, 400, headers);
    const wallet = url.searchParams.get('wallet');
    if (wallet !== null) {
      if (!walletKey(wallet)) return json({ error: 'bad_wallet' }, 400, headers);
      return json({ enabled: true, ts: now, message: linkMessage(siteHost(env, request), wallet, id, now) }, 200, headers);
    }
    let row = await env.DB.prepare('SELECT wallet, amount, tier, at FROM holders WHERE id = ?').bind(id).first();
    // the game's "Check balance" button asks for a fresh read, which is still held to one per 30 s per player
    const maxAge = url.searchParams.get('fresh') ? 30000 : HOLDER_FRESH_MS;
    if (row && now - row.at > maxAge) {
      try {
        const amount = await balance(env, row.wallet), tier = holderTier(env, amount);
        await env.DB.prepare('UPDATE holders SET amount = ?1, tier = ?2, at = ?3 WHERE id = ?4').bind(amount, tier, now, id).run();
        row = { wallet: row.wallet, amount, tier, at: now };
      } catch (e) { console.error('holder refresh failed'); }               // RPC trouble: keep the last known tier
    }
    return json(view(env, row), 200, headers);
  } catch (e) {
    console.error('holder api failed');
    return json({ error: 'server_error' }, 500, headers);
  }
}

export async function onRequestPost({ env, request }) {
  const headers = cors(env);
  try {
    if (env.ALLOW_ORIGIN && request.headers.get('Origin') !== env.ALLOW_ORIGIN) return json({ error: 'forbidden_origin' }, 403, headers);
    if (!rpcUrl(env)) return json({ enabled: false, error: 'not_configured' }, 503, headers);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'bad_json' }, 400, headers); }
    const id = cleanId(body && body.id);
    if (!id) return json({ error: 'bad_id' }, 400, headers);
    const now = Date.now();

    if (body.unlink === true) {
      await env.DB.prepare('DELETE FROM holders WHERE id = ?').bind(id).run();
      return json(view(env, null), 200, headers);
    }

    const wallet = body.wallet, key = walletKey(wallet), sig = b64decode(body.sig), ts = Math.floor(Number(body.ts));
    if (!key) return json({ error: 'bad_wallet' }, 400, headers);
    if (!sig || sig.length !== 64) return json({ error: 'bad_signature' }, 400, headers);
    if (!Number.isFinite(ts) || ts > now + 60000 || now - ts > SIGN_WINDOW_MS) return json({ error: 'expired' }, 422, headers);

    const ip = 'h:' + await sha256('rcr:' + (request.headers.get('CF-Connecting-IP') || 'unknown'));
    const seen = await env.DB.prepare('SELECT at FROM throttle WHERE ip = ?').bind(ip).first();
    if (seen && now - seen.at < POST_GAP_MS) return json({ error: 'slow_down' }, 429, headers);
    await env.DB.prepare('INSERT INTO throttle (ip, at) VALUES (?1, ?2) ON CONFLICT(ip) DO UPDATE SET at = excluded.at').bind(ip, now).run();

    // the signature has to cover exactly this site, wallet, player and time
    const message = new TextEncoder().encode(linkMessage(siteHost(env, request), wallet, id, ts));
    if (!(await verify(key, sig, message))) return json({ error: 'bad_signature' }, 401, headers);

    let amount;
    try { amount = await balance(env, wallet); } catch (e) { console.error('holder balance failed'); return json({ error: 'rpc_unavailable' }, 502, headers); }
    const tier = holderTier(env, amount);
    await env.DB.prepare(`INSERT INTO holders (id, wallet, amount, tier, at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT(id) DO UPDATE SET wallet = excluded.wallet, amount = excluded.amount, tier = excluded.tier, at = excluded.at`).bind(id, wallet, amount, tier, now).run();
    // a wallet backs a few players at most: the oldest links beyond that are dropped
    await env.DB.prepare(`DELETE FROM holders WHERE wallet = ?1 AND id NOT IN (SELECT id FROM holders WHERE wallet = ?1 ORDER BY at DESC LIMIT ${PER_WALLET})`).bind(wallet).run();
    return json(view(env, { wallet, amount, tier, at: now }), 200, headers);
  } catch (e) {
    console.error('holder api failed');
    return json({ error: 'server_error' }, 500, headers);
  }
}
