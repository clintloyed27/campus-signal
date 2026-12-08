import { createServer } from 'node:http';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const derive = promisify(scrypt);
const storage = process.env.DATA_DIR || './data';
mkdirSync(storage, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(join(storage, 'campus.sqlite'));
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS admins (email TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, area TEXT NOT NULL, location TEXT NOT NULL,
    category TEXT NOT NULL, note TEXT NOT NULL, lat REAL, lon REAL,
    status TEXT NOT NULL DEFAULT 'New', created TEXT NOT NULL, mime TEXT NOT NULL, photo BLOB NOT NULL
  );
`);
const areas = ['Academic Block', 'Library', 'Student Commons', 'Sports Complex', 'Other'];
const categories = ['Wall & paint', 'Furniture', 'Flooring', 'Fixtures', 'Signage', 'Other'];
const statuses = ['New', 'In progress', 'Resolved'];
const files = new Map([['/', ['text/html', 'index.html']], ['/app.js', ['text/javascript', 'app.js']], ['/style.css', ['text/css', 'style.css']]].map(([path, [type, file]]) => [path, [type, readFileSync(new URL('./public/' + file, import.meta.url))]]));
const secure = process.env.SECURE_COOKIES === '1';
const invite = process.env.ADMIN_INVITE_CODE || '';
if (invite && invite.length < 24) throw new Error('ADMIN_INVITE_CODE requires at least 24 characters.');
const lifetime = 12 * 60 * 60 * 1000;
const clients = new Set();
const attempts = new Map();

function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function matches(a, b) { return timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b))); }
function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function field(value, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) fail(400, 'Check the required fields and their lengths.');
  return value.trim();
}
async function json(req, max = 8192) {
  if (req.headers['content-type'] !== 'application/json') fail(415, 'Expected JSON.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > max) fail(413, 'The upload is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks)); } catch { fail(400, 'Invalid request.'); }
}
function token(req) { return req.headers.cookie?.match(/(?:^|;\s*)campus_session=([a-f0-9]{64})(?:;|$)/)?.[1]; }
function session(req) {
  const value = token(req);
  return value && db.prepare('SELECT email, expires FROM sessions WHERE token=? AND expires>?').get(hash(value), Date.now());
}
function setCookie(res, value, seconds) {
  res.setHeader('Set-Cookie', `campus_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`);
}
function change() {
  for (const client of clients) if (!client.write('event: reports\ndata: changed\n\n')) client.end();
}
setInterval(() => {
  for (const [response, request] of streams) {
    if (!session(request) || !response.write(': heartbeat\n\n')) response.end();
  }
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  for (const [key, limit] of attempts) if (limit.until < Date.now()) attempts.delete(key);
}, 15000).unref();
const streams = new Map();

function limit(req, kind, max, interval) {
  const proxy = process.env.TRUST_PROXY === '1';
  const address = (proxy && req.headers['x-real-ip']) || req.socket.remoteAddress;
  const key = kind + ':' + address;
  let item = attempts.get(key);
  if (!item || item.until <= Date.now()) {
    item = { count: 0, until: Date.now() + interval };
    attempts.set(key, item);
  }
  if (++item.count > max) fail(429, 'Too many attempts. Try again later.');
}
function image(value) {
  if (typeof value !== 'string') fail(400, 'Attach a damage photo.');
  const parts = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!parts) fail(400, 'Upload a JPEG, PNG, or WebP photo.');
  const [, kind, data] = parts;
  const photo = Buffer.from(data, 'base64');
  if (photo.length > 6 * 1024 * 1024) fail(413, 'Use a photo under 6 MB.');
  const valid = kind === 'jpeg' ? photo.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    : kind === 'png' ? photo.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : photo.toString('ascii', 0, 4) === 'RIFF' && photo.toString('ascii', 8, 12) === 'WEBP';
  if (!valid) fail(400, 'The photo does not match its image format.');
  return { mime: 'image/' + kind, photo };
}
async function route(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  const { method } = req;
  if (method === 'GET' && files.has(path)) {
    const [type, file] = files.get(path);
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
    return res.end(file);
  }
  if (method === 'GET' && path === '/health') {
    db.prepare('SELECT 1').get();
    return reply(res, 200, { status: 'ok' });
  }
  if (method !== 'GET' && req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Cross-site request denied.');
  if (method === 'POST' && ['/api/login', '/api/signup'].includes(path)) {
    limit(req, 'auth', 15, 600000);
    const body = await json(req);
    if (!body || typeof body !== 'object') fail(400, 'Invalid request.');
    const email = field(body.email, 5, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
    const password = body.password;
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) fail(400, 'Use a password between 12 and 128 characters.');
    if (path === '/api/signup') {
      if (!invite || typeof body.invite !== 'string' || !matches(invite, body.invite)) fail(403, 'A valid staff invitation code is required.');
      const salt = randomBytes(24).toString('hex');
      const derived = await derive(password, salt, 64);
      if (!db.prepare('INSERT OR IGNORE INTO admins VALUES (?,?,?)').run(email, salt, derived.toString('hex')).changes) fail(409, 'An account already exists for that email.');
    } else {
      const admin = db.prepare('SELECT * FROM admins WHERE email=?').get(email);
      const derived = await derive(password, admin?.salt || 'missing-account-salt', 64);
      if (!admin || !matches(derived.toString('hex'), admin.hash)) fail(401, 'Email or password is incorrect.');
    }
    const value = randomBytes(32).toString('hex');
    if (token(req)) db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token(req)));
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(value), email, Date.now() + lifetime);
    setCookie(res, value, lifetime / 1000);
    return reply(res, 200, { email });
  }
  if (method === 'GET' && path === '/api/session') return reply(res, 200, { email: session(req)?.email || null });
  if (method === 'POST' && path === '/api/reports') {
    limit(req, 'upload', 40, 600000);
    const body = await json(req, 9 * 1024 * 1024);
    if (!body || !areas.includes(body.area) || !categories.includes(body.category)) fail(400, 'Choose a campus area and damage type.');
    const location = field(body.location, 3, 160);
    const note = field(body.note ?? '', 0, 1000);
    const { lat = null, lon = null } = body;
    if ((lat !== null || lon !== null) && (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180)) fail(400, 'Invalid GPS coordinates.');
    const { mime, photo } = image(body.photo);
    const created = new Date().toISOString();
    const id = Number(db.prepare('INSERT INTO reports (area,location,category,note,lat,lon,created,mime,photo) VALUES (?,?,?,?,?,?,?,?,?)').run(body.area, location, body.category, note, lat, lon, created, mime, photo).lastInsertRowid);
    change();
    return reply(res, 201, { id, created });
  }
  if (!path.startsWith('/api/')) fail(404, 'Page not found.');
  const admin = session(req);
  if (!admin) fail(401, 'Sign in to view staff records.');
  if (method === 'POST' && path === '/api/logout') {
    db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token(req)));
    for (const [response, request] of streams) if (token(request) === token(req)) response.end();
    setCookie(res, '', 0);
    return reply(res, 200, { ok: true });
  }
  if (method === 'GET' && path === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.write('event: reports\ndata: connected\n\n');
    clients.add(res);
    streams.set(res, req);
    res.on('close', () => { clients.delete(res); streams.delete(res); });
    return;
  }
  if (method === 'GET' && path === '/api/reports') {
    return reply(res, 200, db.prepare('SELECT id, area, location, category, note, lat, lon, status, created FROM reports ORDER BY id DESC').all());
  }
  const photoRoute = /^\/api\/reports\/(\d+)\/photo$/.exec(path);
  if (method === 'GET' && photoRoute) {
    const row = db.prepare('SELECT mime, photo FROM reports WHERE id=?').get(photoRoute[1]);
    if (!row) fail(404, 'Photo not found.');
    res.writeHead(200, { 'Content-Type': row.mime, 'Content-Length': row.photo.length });
    return res.end(row.photo);
  }
  const reportRoute = /^\/api\/reports\/(\d+)$/.exec(path);
  if (method === 'PATCH' && reportRoute) {
    const body = await json(req);
    if (!statuses.includes(body?.status)) fail(400, 'Choose a valid report status.');
    if (!db.prepare('UPDATE reports SET status=? WHERE id=?').run(body.status, reportRoute[1]).changes) fail(404, 'Report not found.');
    change();
    return reply(res, 200, { status: body.status });
  }
  fail(404, 'Endpoint not found.');
}

createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  route(req, res).catch(error => {
    if (!error.status) console.error(error);
    if (!res.headersSent) reply(res, error.status || 500, { error: error.status ? error.message : 'Something went wrong. Try again.' });
    else res.end();
  });
}).listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1', () => {
  console.log('Campus Signal listening on port ' + (process.env.PORT || 8080));
});
