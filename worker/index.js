// Iolite original-file store: R2 + one quota Durable Object. Routes: PUT/GET/DELETE /f/{sha256}
import { DurableObject } from 'cloudflare:workers';

const PROJECT = 'iolite-56167', ORIGIN = 'https://aexnsem.github.io';
const MAX_FILE = 60 * 1024 * 1024, USER_CAP = 300e6, GLOBAL_CAP = 9e9;
const MONTH_PUTS = 500000, DAY_PUTS = 200, STALE = 15 * 60 * 1000;
const JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CORS = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' };
const reply = (status, body = null, extra = {}) => new Response(body, { status, headers: { ...CORS, ...extra } });

let keys = [], until = 0;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const json = s => JSON.parse(new TextDecoder().decode(bytes(s)));

async function uidFrom(req) {
  try {
    const [h, p, s] = (req.headers.get('Authorization') || '').replace(/^Bearer /, '').split('.');
    const head = json(h), c = json(p), now = Date.now() / 1000;
    if (head.alg !== 'RS256' || c.aud !== PROJECT || c.iss !== 'https://securetoken.google.com/' + PROJECT) return null;
    if (!(c.exp > now) || !(c.iat <= now + 60) || !(c.auth_time <= now + 60)) return null;
    if (typeof c.sub !== 'string' || !c.sub || c.sub.includes('/') || c.firebase?.sign_in_provider !== 'google.com') return null;
    if (Date.now() > until) {
      const r = await fetch(JWKS);
      if (!r.ok) return null;
      keys = (await r.json()).keys; until = Date.now() + 3600000;
    }
    const jwk = keys.find(k => k.kid === head.kid);
    if (!jwk) return null;
    const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', jwk, alg, false, ['verify']);
    return (await crypto.subtle.verify(alg, key, bytes(s), new TextEncoder().encode(h + '.' + p))) ? c.sub : null;
  } catch (e) { return null; }
}

// One instance for the whole bucket, so every check-and-reserve is atomic.
export class Quota extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS f(uid TEXT, hash TEXT, size INTEGER, done INTEGER, at INTEGER, PRIMARY KEY(uid,hash))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS w(k TEXT PRIMARY KEY, n INTEGER)');
  }
  row(q, ...a) { return this.sql.exec(q, ...a).toArray()[0]; }
  async sweep() {
    const cut = Date.now() - STALE;
    for (const r of this.sql.exec('SELECT uid, hash FROM f WHERE done=0 AND at<? LIMIT 20', cut).toArray()) {
      const found = await this.env.BUCKET.head(r.uid + '/' + r.hash);
      if (found) this.sql.exec('UPDATE f SET done=1 WHERE uid=? AND hash=?', r.uid, r.hash);
      else this.sql.exec('DELETE FROM f WHERE uid=? AND hash=? AND done=0 AND at<?', r.uid, r.hash, cut);
    }
  }
  async reserve(uid, hash, size) {
    await this.sweep();
    // No await below this line: the check and the insert cannot interleave.
    const old = this.row('SELECT done FROM f WHERE uid=? AND hash=?', uid, hash);
    if (old) return old.done ? 200 : 409;
    const mine = this.row('SELECT COALESCE(SUM(size),0) n FROM f WHERE uid=?', uid).n;
    const all = this.row('SELECT COALESCE(SUM(size),0) n FROM f').n;
    if (mine + size > USER_CAP || all + size > GLOBAL_CAP) return 507;
    const day = new Date().toISOString().slice(0, 10), m = 'm:' + day.slice(0, 7), d = 'd:' + uid + ':' + day;
    const used = k => this.row('SELECT n FROM w WHERE k=?', k)?.n || 0;
    if (used(m) >= MONTH_PUTS || used(d) >= DAY_PUTS) return 429;
    for (const k of [m, d]) this.sql.exec('INSERT INTO w VALUES(?,1) ON CONFLICT(k) DO UPDATE SET n=n+1', k);
    this.sql.exec('INSERT INTO f VALUES(?,?,?,0,?)', uid, hash, size, Date.now());
    return 201;
  }
  commit(uid, hash) {
    if (!this.row('SELECT 1 x FROM f WHERE uid=? AND hash=?', uid, hash)) return false;
    this.sql.exec('UPDATE f SET done=1 WHERE uid=? AND hash=?', uid, hash);
    return true;
  }
  release(uid, hash) { this.sql.exec('DELETE FROM f WHERE uid=? AND hash=? AND done=0', uid, hash); }
  remove(uid, hash) { this.sql.exec('DELETE FROM f WHERE uid=? AND hash=?', uid, hash); }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return reply(204);
    try {
      const hash = (new URL(req.url).pathname.match(/^\/f\/([0-9a-f]{64})$/) || [])[1];
      if (!hash) return reply(404);
      const uid = await uidFrom(req);
      if (!uid) return reply(401);
      const key = uid + '/' + hash, quota = env.QUOTA.get(env.QUOTA.idFromName('all'));
      if (req.method === 'GET') {
        const o = await env.BUCKET.get(key);
        return o ? reply(200, o.body, { 'Content-Type': o.httpMetadata?.contentType || 'application/octet-stream', 'Content-Length': String(o.size), 'Cache-Control': 'no-store' }) : reply(404);
      }
      if (req.method === 'DELETE') {
        await env.BUCKET.delete(key);
        await quota.remove(uid, hash);
        return reply(204);
      }
      if (req.method !== 'PUT') return reply(405);
      const size = Number(req.headers.get('Content-Length'));
      if (!(size > 0)) return reply(411);
      if (size > MAX_FILE) return reply(413);
      const state = await quota.reserve(uid, hash, size);
      if (state !== 201) return reply(state);
      try {
        // R2 rejects the upload if the bytes do not match the hash in the URL.
        await env.BUCKET.put(key, req.body, { sha256: hash, httpMetadata: { contentType: req.headers.get('Content-Type') || 'application/octet-stream' } });
      } catch (e) {
        await quota.release(uid, hash);
        return reply(400);
      }
      if (await quota.commit(uid, hash)) return reply(201);
      await env.BUCKET.delete(key);
      return reply(409);
    } catch (e) { return reply(500); }
  }
};
