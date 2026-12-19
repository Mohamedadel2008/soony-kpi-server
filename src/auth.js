'use strict';

/**
 * الجلسات والكوكيز وحماية الطلبات.
 *
 * - توكن الجلسة عشوائي 32 بايت، والسيرفر بيخزن SHA-256 بتاعه بس.
 * - كل جلسة معاها CSRF token خاص بيها، بيتطلب في هيدر X-CSRF-Token
 *   على أي طلب بيغيّر حاجة (POST/PUT/PATCH/DELETE).
 * - الكوكي httpOnly + SameSite=Strict + Secure على HTTPS.
 * - الجلسة بتخلص بعد ساعتين، والكوكي نفسه session-scoped: أول ما يقفل المتصفح تخلص.
 * - الدخول بيتقفل بعد 5 محاولات غلط من نفس العنوان في 15 دقيقة.
 */

const crypto = require('crypto');

const SESSION_COOKIE = 'kpi_session';
const SESSION_HOURS = 2;
const SESSION_MAX_AGE = SESSION_HOURS * 60 * 60;

function nowIso() {
  return new Date().toISOString();
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/* ------------------------------------------------------------------ */
/* الكوكيز                                                             */
/* ------------------------------------------------------------------ */

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const chunk of header.split(';')) {
    const index = chunk.indexOf('=');
    if (index === -1) continue;
    const key = chunk.slice(0, index).trim();
    const value = chunk.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

/* لما الواجهة تبقى على دومين تاني (GitHub Pages) الكوكي لازم SameSite=None عشان تتبعت،
   وده مسموح بس مع Secure. الحماية من CSRF بتيجي من التوكن + فحص الأصل مش من الكوكي. */
function cookieSameSite() {
  return process.env.COOKIE_CROSS_SITE === '1' ? 'None' : 'Strict';
}

function sessionCookie(token, secure) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${cookieSameSite()}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(secure) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    `SameSite=${cookieSameSite()}`,
    'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/* الأصول المسموح لها تكتب: أصل الموقع نفسه + أي أصل متسجل في CORS_ORIGINS
   (مثلاً نسخة GitHub Pages). أي أصل تاني بيترفض — مفيش wildcard هنا. */
function allowedOrigins() {
  const list = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    value.split(',').forEach((raw) => {
      const item = raw.trim();
      if (!item) return;
      try {
        list.add(new URL(item).origin.toLowerCase());
      } catch {
        /* ignore malformed */
      }
    });
  };
  add(process.env.PUBLIC_ORIGIN);
  add(process.env.CORS_ORIGINS);
  return list;
}

function originAllowed(origin) {
  if (!origin) return false;
  let normalized = null;
  try {
    normalized = new URL(origin).origin.toLowerCase();
  } catch {
    return false;
  }
  return allowedOrigins().has(normalized);
}

function isSecureRequest(req) {
  if (process.env.COOKIE_SECURE === '1') return true;
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim() === 'https';
}

/* ------------------------------------------------------------------ */
/* الجلسات (متخزنة في SQLite على السيرفر)                              */
/* ------------------------------------------------------------------ */

function createSession(db, role) {
  const token = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, csrf, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(hashToken(token), csrf, role, nowIso(), expiresAt);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
  return { token, csrf, maxAge: SESSION_MAX_AGE };
}

function getSession(db, token) {
  if (!token) return null;
  const row = db
    .prepare('SELECT csrf, role, expires_at FROM sessions WHERE token_hash = ?')
    .get(hashToken(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    return null;
  }
  return row;
}

function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

function deleteAllSessions(db) {
  db.prepare('DELETE FROM sessions').run();
}

/** يضيف req.session = { role, csrf } على كل طلب. */
function attachSession(db) {
  return (req, res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const row = getSession(db, token);
    req.sessionToken = row ? token : null;
    req.session = row ? { role: row.role, csrf: row.csrf } : { role: 'guest', csrf: null };
    next();
  };
}

/** 401 لو مفيش جلسة أصلاً، 403 لو الجلسة مش مدير. */
function requireAdmin(req, res, next) {
  if (!req.session || !req.sessionToken) {
    return res.status(401).json({ error: 'unauthorized', message: 'لازم تسجل دخول كمدير.' });
  }
  if (req.session.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden', message: 'الإجراء ده للمدير فقط.' });
  }
  return next();
}

/**
 * الأسماء اللي السيرفر معروف بيها. الموقع شغال ورا بروكسي (InstaBox)، فالبروكسي
 * بيغيّر الهوست، فبنسيب الأصل يطابق أي اسم من دول: x-forwarded-host، أو الهوست
 * اللي واصل للسيرفر، أو PUBLIC_ORIGIN اللي متسجل في الـ unit.
 */
function knownHosts(req) {
  const hosts = new Set();
  const first = (value) => (typeof value === 'string' ? value.split(',')[0].trim().toLowerCase() : '');
  const forwarded = first(req.headers['x-forwarded-host']);
  const host = first(req.headers.host);
  if (forwarded) hosts.add(forwarded);
  if (host) hosts.add(host);
  const publicOrigin = first(process.env.PUBLIC_ORIGIN);
  if (publicOrigin) {
    try {
      hosts.add(new URL(publicOrigin).host.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  return hosts;
}

/** حماية CSRF: توكن مطابق للجلسة + نفس الأصل. */
function requireCsrf(req, res, next) {
  const origin = req.headers.origin;
  if (origin) {
    let originHost = null;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = null;
    }
    const sameHost = originHost && knownHosts(req).has(originHost);
    if (!sameHost && !originAllowed(origin)) {
      console.warn('[csrf] origin mismatch', JSON.stringify({
        origin,
        host: req.headers.host || '',
        forwardedHost: req.headers['x-forwarded-host'] || '',
        publicOrigin: process.env.PUBLIC_ORIGIN || '',
      }));
      return res.status(403).json({ error: 'forbidden', message: 'الطلب مرفوض.' });
    }
  }
  const sent = req.headers['x-csrf-token'];
  if (!req.session || !req.session.csrf || typeof sent !== 'string' || sent.length < 16) {
    return res.status(403).json({ error: 'csrf', message: 'الطلب مرفوض.' });
  }
  const a = Buffer.from(sent);
  const b = Buffer.from(req.session.csrf);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'csrf', message: 'الطلب مرفوض.' });
  }
  return next();
}

/* ------------------------------------------------------------------ */
/* تقييد محاولات الدخول                                                */
/* ------------------------------------------------------------------ */

const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

function attemptKey(req) {
  return req.ip || 'unknown';
}

function isThrottled(key) {
  const record = attempts.get(key);
  if (!record) return false;
  if (record.lockedUntil && record.lockedUntil > Date.now()) return true;
  if (Date.now() - record.first > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return record.count >= MAX_ATTEMPTS;
}

function recordFailure(key) {
  const record = attempts.get(key);
  if (!record || Date.now() - record.first > WINDOW_MS) {
    attempts.set(key, { first: Date.now(), count: 1, lockedUntil: 0 });
    return;
  }
  record.count += 1;
  if (record.count >= MAX_ATTEMPTS) record.lockedUntil = Date.now() + LOCK_MS;
}

function clearFailures(key) {
  attempts.delete(key);
}

module.exports = {
  allowedOrigins,
  originAllowed,
  parseCookies,
  sessionCookie,
  clearCookie,
  isSecureRequest,
  createSession,
  getSession,
  destroySession,
  deleteAllSessions,
  attachSession,
  requireAdmin,
  requireCsrf,
  isThrottled,
  recordFailure,
  clearFailures,
  attemptKey,
  SESSION_COOKIE,
  SESSION_HOURS,
};
