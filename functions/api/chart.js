// Today's real chart for the daily course, plus the live price.
//   GET /api/chart -> { day, candles: [[unixSeconds, open, close], ...] oldest first, source, price, h24, day_h24, symbol, mint }
// The candle snapshot is taken once per UTC day and kept in D1, so every player gets the same course.
// The price is refreshed at most every two minutes.
// Data: GeckoTerminal. Without a key its limit is counted per IP address, and Cloudflare's outgoing addresses are
// shared with everybody else's Workers, so keyless calls are often refused (429). With a free CoinGecko Demo key in
// the COINGECKO_API_KEY secret the same data comes from the keyed endpoint, which has its own limit.
// The answer carries "upstream": "ok" or the reason the last upstream call failed, to make this easy to check.
import { cors, json, utcDay, cacheGet, cachePut, DEFAULT_MINT } from '../../server/lib.js';

const PRICE_TTL_MS = 120000;
const FAIL_TTL_MS = 60000;           // after a refused call, leave the upstream alone for a minute
const MAX_CANDLES = 600;

function dataSource(env) {
  const key = env.COINGECKO_API_KEY || '';
  const base = (env.CHART_API_BASE || (key ? 'https://api.coingecko.com/api/v3/onchain' : 'https://api.geckoterminal.com/api/v2')).replace(/\/+$/, '');
  const headers = { accept: 'application/json', 'user-agent': 'red-candle-run/1.0' };
  if (key) headers['x-cg-demo-api-key'] = key;
  return { base, headers, keyed: !!key };
}
async function upstream(src, path) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(src.base + path, { headers: src.headers, signal: AbortSignal.timeout(8000) });
    if (res.ok) return res.json();
    if (res.status === 429 && attempt === 0) { await new Promise(r => setTimeout(r, 900)); continue; }
    throw new Error('http ' + res.status);
  }
}
const num = v => (v === null || v === undefined || !isFinite(Number(v))) ? null : Number(v);

async function loadPool(env, src, mint) {
  let pools = [];
  try {
    const d = await upstream(src, `/networks/solana/tokens/${mint}/pools`);
    pools = (d && Array.isArray(d.data) ? d.data : []).filter(p => p && p.attributes && p.attributes.address);
  } catch (e) {
    // optional fixed pool (TOKEN_POOL in wrangler.toml) for when the pool list cannot be read
    if (!env.TOKEN_POOL) throw e;
    const d = await upstream(src, `/networks/solana/pools/${env.TOKEN_POOL}`);
    if (d && d.data && d.data.attributes && d.data.attributes.address) pools = [d.data];
  }
  if (!pools.length) throw new Error('no pool');
  pools.sort((a, b) => (num(b.attributes.reserve_in_usd) || 0) - (num(a.attributes.reserve_in_usd) || 0));
  const a = pools[0].attributes;
  return {
    pool: a.address,
    price: num(a.base_token_price_usd),
    h24: num(a.price_change_percentage && a.price_change_percentage.h24),
    symbol: String(a.name || '').split('/')[0].trim().slice(0, 16),
  };
}
async function loadCandles(src, pool) {
  const d = await upstream(src, `/networks/solana/pools/${pool}/ohlcv/minute?aggregate=5&limit=1000`);
  const list = d && d.data && d.data.attributes && Array.isArray(d.data.attributes.ohlcv_list) ? d.data.attributes.ohlcv_list : [];
  return list
    .filter(c => Array.isArray(c) && num(c[0]) && num(c[1]) > 0 && num(c[4]) > 0)
    .map(c => [Number(c[0]), Number(c[1]), Number(c[4])])
    .sort((a, b) => a[0] - b[0])
    .slice(-MAX_CANDLES);
}

export async function onRequestOptions({ env }) {
  return new Response(null, { status: 204, headers: cors(env) });
}

export async function onRequestGet({ env }) {
  const headers = cors(env);
  const src = dataSource(env);
  const mint = env.TOKEN_MINT || DEFAULT_MINT;
  const now = Date.now(), day = utcDay(now);
  try {
    // a refused call is remembered for a minute, so a busy title screen does not keep knocking
    const failed = await cacheGet(env, 'upstream_fail');
    const resting = !!failed && now - failed.at < FAIL_TTL_MS && failed.value && failed.value.keyed === src.keyed;
    let problem = resting ? failed.value.why : '';
    const fail = async (what, e) => {
      problem = what + ': ' + String(e && e.message || e).slice(0, 60);
      console.error('chart upstream failed:', problem);
      try { await cachePut(env, 'upstream_fail', { why: problem, keyed: src.keyed }, now); } catch (x) {}
    };

    // live price, shared by all players for two minutes
    let live = await cacheGet(env, 'price');
    if ((!live || now - live.at > PRICE_TTL_MS) && !resting) {
      try { const fresh = await loadPool(env, src, mint); await cachePut(env, 'price', fresh, now); live = { value: fresh, at: now }; }
      catch (e) { await fail('pool', e); }
    }
    const info = live ? live.value : null;

    // today's candle snapshot
    let snap = await cacheGet(env, 'chart:' + day), source = 'live';
    if (!snap && info && info.pool && !problem) {
      try {
        const candles = await loadCandles(src, info.pool);
        if (candles.length) { const value = { candles, h24: info.h24 }; await cachePut(env, 'chart:' + day, value, now); snap = { value, at: now }; }
        else problem = 'candles: empty list';
      } catch (e) { await fail('candles', e); }
    }
    if (!snap) {
      // fall back to the most recent snapshot we have; the game uses a practice chart if there is none
      const last = await env.DB.prepare("SELECT v FROM cache WHERE k LIKE 'chart:%' ORDER BY k DESC LIMIT 1").first();
      if (last) { try { snap = { value: JSON.parse(last.v) }; source = 'stale'; } catch (e) { snap = null; } }
    }
    return json({
      day,
      source: snap ? source : 'none',
      candles: snap ? snap.value.candles : [],
      day_h24: snap ? num(snap.value.h24) : null,
      price: info ? info.price : null,
      h24: info ? info.h24 : null,
      symbol: info ? info.symbol : null,
      mint,
      upstream: problem || 'ok',
      keyed: src.keyed,
    }, 200, headers);
  } catch (e) {
    console.error('chart api failed:', e && e.message);
    return json({ error: 'server_error', day, candles: [] }, 500, headers);
  }
}
