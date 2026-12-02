// Red Candle Run leaderboards: Cloudflare Pages Function backed by D1.
//   GET  /api/scores?board=all|week|day&day=YYYY-MM-DD&limit=20&id=<playerId>
//        -> { board, scores: [{name, score, dist, flumes, mine}], me: {score, dist, flumes, rank} | null }
//   POST /api/scores  {id, name, score, dist, flumes, mode: 'endless'|'daily', day}
//        -> { ok, flumes, ranks: [{board, rank, best}] }
// Every run counts for the all-time board, which is the one the game shows. Endless runs are also kept on
// this week's board and daily-chart runs on that day's board, for older copies of the game that still ask for them.
// One row per player per board; a post only ever raises that player's best there.
// flumes = most Yule Log Flumes cleared in one run; 3 or more shows the Log Lord badge.
import { cors, json, utcDay, isoWeek, FIB, FLUME_M, HOLDER_SHOWN_MS } from '../../server/lib.js';

const MAX_DIST = 100000;          // metres
const POST_GAP_MS = 3000;         // one post per IP every 3 s

const cleanId = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v)) ? v : null;
const cleanDay = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : null;
function cleanName(v) {
  if (typeof v !== 'string') return null;
  const name = v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return name.length >= 2 ? name : null;
}
// A bag is cash picked up (worth x1.25 on a green day) plus $10 per metre, so it can never be below
// 10 x distance, and nobody collects more than a few notes per metre. Bear bounties ($500 each, about
// one bear per 130 m), rocket flights and up to three mission rewards a run sit on top of that.
// This only stops lazy fakes.
function plausible(score, dist) {
  return Number.isInteger(score) && Number.isInteger(dist)
    && dist >= 0 && dist <= MAX_DIST
    && score >= dist * 10 && score <= dist * 160 + 25000;
}
// You cannot have cleared more flumes than the run's distance has passed.
const flumesPossible = dist => FIB.filter(m => dist >= m + FLUME_M - 2).length;
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// The all-time board lives in `scores`; weekly and daily boards live in `boards`, keyed by period.
function boardKey(board, now, day) {
  if (board === 'week') return 'week:' + isoWeek(now);
  if (board === 'day') return 'day:' + (day || utcDay(now));
  return null;                                                   // all-time
}
async function topRows(env, key, limit, now) {
  // holder tier of a linked wallet, if it was checked recently enough to still be shown
  const fresh = now - HOLDER_SHOWN_MS;
  try {
    const q = key
      ? env.DB.prepare(`SELECT b.id, b.name, b.score, b.dist, b.flumes, h.tier FROM boards b LEFT JOIN holders h ON h.id = b.id AND h.at > ?3
          WHERE b.board = ?1 ORDER BY b.score DESC, b.at ASC LIMIT ?2`).bind(key, limit, fresh)
      : env.DB.prepare(`SELECT s.id, s.name, s.score, s.dist, s.flumes, h.tier FROM scores s LEFT JOIN holders h ON h.id = s.id AND h.at > ?2
          ORDER BY s.score DESC, s.at ASC LIMIT ?1`).bind(limit, fresh);
    return (await q.all()).results;
  } catch (e) {
    // the holders table is missing (schema.sql not re-run after an update): the boards still work, without tiers
    const q = key
      ? env.DB.prepare('SELECT id, name, score, dist, flumes FROM boards WHERE board = ?1 ORDER BY score DESC, at ASC LIMIT ?2').bind(key, limit)
      : env.DB.prepare('SELECT id, name, score, dist, flumes FROM scores ORDER BY score DESC, at ASC LIMIT ?1').bind(limit);
    return (await q.all()).results;
  }
}
async function myRow(env, key, id) {
  return key
    ? env.DB.prepare(`SELECT score, dist, flumes, (SELECT COUNT(*) + 1 FROM boards b2 WHERE b2.board = ?1 AND b2.score > boards.score) AS rank
        FROM boards WHERE board = ?1 AND id = ?2`).bind(key, id).first()
    : env.DB.prepare(`SELECT score, dist, flumes, (SELECT COUNT(*) + 1 FROM scores s2 WHERE s2.score > scores.score) AS rank
        FROM scores WHERE id = ?1`).bind(id).first();
}
async function upsert(env, key, r) {
  const keep = `name = excluded.name,
      flumes = MAX(%T.flumes, excluded.flumes),
      dist  = CASE WHEN excluded.score > %T.score THEN excluded.dist ELSE %T.dist END,
      at    = CASE WHEN excluded.score > %T.score THEN excluded.at   ELSE %T.at   END,
      score = MAX(%T.score, excluded.score)`;
  if (key) {
    await env.DB.prepare(`INSERT INTO boards (board, id, name, score, dist, at, flumes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
      ON CONFLICT(board, id) DO UPDATE SET ${keep.replace(/%T/g, 'boards')}`).bind(key, r.id, r.name, r.score, r.dist, r.now, r.flumes).run();
  } else {
    await env.DB.prepare(`INSERT INTO scores (id, name, score, dist, at, flumes) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT(id) DO UPDATE SET ${keep.replace(/%T/g, 'scores')}`).bind(r.id, r.name, r.score, r.dist, r.now, r.flumes).run();
  }
}

export async function onRequestOptions({ env }) {
  return new Response(null, { status: 204, headers: cors(env) });
}

export async function onRequestGet({ env, request }) {
  const headers = cors(env);
  try {
    const url = new URL(request.url), now = Date.now();
    const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 20));
    const id = cleanId(url.searchParams.get('id'));
    const board = ['week', 'day'].includes(url.searchParams.get('board')) ? url.searchParams.get('board') : 'all';
    const key = boardKey(board, now, cleanDay(url.searchParams.get('day')));
    const rows = await topRows(env, key, limit, now);
    const me = id ? await myRow(env, key, id) : null;
    return json({
      board, period: key,
      scores: rows.map(r => ({ name: r.name, score: r.score, dist: r.dist, flumes: r.flumes || 0, tier: r.tier || 0, mine: !!id && r.id === id })),
      me: me ? { score: me.score, dist: me.dist, flumes: me.flumes || 0, rank: me.rank } : null,
    }, 200, headers);
  } catch (e) {
    console.error('scores api failed:', e && e.message);
    return json({ error: 'server_error' }, 500, headers);
  }
}

export async function onRequestPost({ env, request }) {
  const headers = cors(env);
  try {
    if (env.ALLOW_ORIGIN && request.headers.get('Origin') !== env.ALLOW_ORIGIN) return json({ error: 'forbidden_origin' }, 403, headers);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'bad_json' }, 400, headers); }
    const id = cleanId(body && body.id), name = cleanName(body && body.name);
    const score = Math.floor(Number(body && body.score)), dist = Math.floor(Number(body && body.dist));
    const flumes = Math.floor(Number((body && body.flumes) || 0));
    if (!id) return json({ error: 'bad_id' }, 400, headers);
    if (!name) return json({ error: 'bad_name' }, 400, headers);
    if (!plausible(score, dist)) return json({ error: 'implausible_score' }, 422, headers);
    if (!Number.isInteger(flumes) || flumes < 0 || flumes > flumesPossible(dist)) return json({ error: 'implausible_flumes' }, 422, headers);

    const now = Date.now();
    const daily = body && body.mode === 'daily';
    let keys;
    if (daily) {
      // a daily run counts for the day it was played on: today, or yesterday if it finished just after midnight UTC
      const today = utcDay(now), day = cleanDay(body.day) || today;
      const ok = day === today || (day === utcDay(now - 86400000) && now - Date.parse(today + 'T00:00:00Z') < 30 * 60000);
      if (!ok) return json({ error: 'day_closed' }, 422, headers);
      keys = [['day', 'day:' + day], ['all', null]];
    } else keys = [['week', boardKey('week', now)], ['all', null]];

    const ip = await sha256('rcr:' + (request.headers.get('CF-Connecting-IP') || 'unknown'));
    const seen = await env.DB.prepare('SELECT at FROM throttle WHERE ip = ?').bind(ip).first();
    if (seen && now - seen.at < POST_GAP_MS) return json({ error: 'slow_down' }, 429, headers);
    await env.DB.prepare('INSERT INTO throttle (ip, at) VALUES (?1, ?2) ON CONFLICT(ip) DO UPDATE SET at = excluded.at').bind(ip, now).run();

    const ranks = []; let bestFlumes = flumes;
    for (const [board, key] of keys) {
      await upsert(env, key, { id, name, score, dist, flumes, now });
      const row = await myRow(env, key, id);
      ranks.push({ board, rank: row.rank, best: row.score }); bestFlumes = Math.max(bestFlumes, row.flumes || 0);
    }
    return json({ ok: true, flumes: bestFlumes, ranks }, 200, headers);
  } catch (e) {
    console.error('scores api failed:', e && e.message);
    return json({ error: 'server_error' }, 500, headers);
  }
}
