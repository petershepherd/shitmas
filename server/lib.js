// Shared helpers for the Red Candle Run API (Cloudflare Pages Functions + D1).

export const FIB = [610, 987, 1597, 2584, 4181, 6765, 10946, 17711];   // flume start distances (m), same as the game
export const FLUME_M = 55;                                              // length of one flume in metres
export const DEFAULT_MINT = 'Ega2JWfYufUtmhPCDa3KZySBmGfH2kUPxg3UTk8Epump';

// Holder tiers: how many whole tokens a linked wallet must hold. With a supply of 1,000,000,000 these are
// 0.001 %, 0.01 %, 0.1 %, 1 %, 2 % and 3 %. Override with HOLDER_TIERS = "10000,100000,..." in wrangler.toml.
export const TOKEN_SUPPLY = 1000000000;
export const HOLDER_TIERS = [10000, 100000, 1000000, 10000000, 20000000, 30000000];
export const HOLDER_FRESH_MS = 10 * 60000;                              // re-read a linked wallet's balance at most this often
export const HOLDER_SHOWN_MS = 7 * 86400000;                            // a tier not re-checked for this long drops off the boards
export function holderTiers(env) {
  const raw = env && typeof env.HOLDER_TIERS === 'string' ? env.HOLDER_TIERS.split(',').map(v => Number(v.trim())) : null;
  const ok = raw && raw.length >= 1 && raw.length <= 12 && raw.every((v, i) => Number.isFinite(v) && v > 0 && (i === 0 || v > raw[i - 1]));
  return ok ? raw : HOLDER_TIERS;
}
export function holderTier(env, amount) {
  let tier = 0; for (const min of holderTiers(env)) { if (amount >= min) tier++; else break; }
  return tier;
}

export function cors(env) {
  return {
    'Access-Control-Allow-Origin': (env && env.ALLOW_ORIGIN) || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
export function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
// ISO week of a UTC timestamp, e.g. "2026-W48"
export function isoWeek(ms) {
  const d = new Date(ms); const day = (d.getUTCDay() + 6) % 7;            // Monday = 0
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const jan4 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return thu.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
}

export async function cacheGet(env, key) {
  const row = await env.DB.prepare('SELECT v, at FROM cache WHERE k = ?').bind(key).first();
  if (!row) return null;
  try { return { value: JSON.parse(row.v), at: row.at }; } catch (e) { return null; }
}
export async function cachePut(env, key, value, now) {
  await env.DB.prepare('INSERT INTO cache (k, v, at) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at')
    .bind(key, JSON.stringify(value), now).run();
}
