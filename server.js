'use strict';

/**
 * Soony team KPI tracker — server entry point.
 *
 *   npm install
 *   npm start            →  http://localhost:3000
 *
 * Environment variables (all optional, see README):
 *   PORT            port to listen on (default 3000)
 *   DATA_DIR        folder for the SQLite database (default ./data)
 *   ADMIN_PASSWORD  أول كلمة سر للمدير — بتستخدم مرة واحدة بس وقت إنشاء القاعدة
 *   COOKIE_SECURE   خليها 1 عشان تفرض كوكي Secure حتى لو الـ proxy مش بيقول HTTPS
 */

const path = require('path');
const express = require('express');
const dbm = require('./src/db');
const { initDb } = dbm;
const auth = require('./src/auth');
const createApi = require('./src/api');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const db = initDb();
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; " +
      "frame-ancestors 'self'"
  );
  if (auth.isSecureRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (req.path.startsWith('/api/')) {
    // بيانات الفريق مش بتتكاش في المتصفح ولا في أي proxy.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

/* ------------------------------------------------------------------ */
/* CORS: الواجهة ممكن تشتغل من GitHub Pages وأصلها مختلف عن الـ API.   */
/* بنسمح بالأصول المسجّلة بس (PUBLIC_ORIGIN / CORS_ORIGINS) — مش أي أصل. */
/* ------------------------------------------------------------------ */
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && auth.originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.status(204).end();
  } else if (origin && req.method === 'OPTIONS') {
    // أصل غريب: منرجعش أي هيدر CORS، والمتصفح هيمنع الطلب.
    return res.status(403).json({ error: 'forbidden', message: 'الطلب مرفوض.' });
  }
  return next();
});

app.use(express.json({ limit: '1mb' }));
app.use(auth.attachSession(db));

// لوحة الإدارة مش بتتفتح بالرابط: من غير جلسة مدير مفيش صفحة، تحويل للرئيسية.
app.get(['/admin', '/admin/*', '/dashboard/admin'], (req, res) => {
  if (req.session.role !== 'admin') return res.redirect(302, '/');
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use('/api', createApi(db));

// صور الأعضاء: ملفات ثابتة تحت مجلد الرفع، بكاش طويل لأن الاسم بيتغير مع كل صورة.
// الصور الجديدة متخزنة في قاعدة البيانات، فمش بتضيع مع أي إعادة تشغيل أو تحديث.
app.get('/uploads/p/:id', (req, res) => {
  const photo = dbm.getPhoto(db, String(req.params.id));
  if (!photo) return res.status(404).type('text/plain; charset=utf-8').send('الصورة مش موجودة.');
  res.setHeader('Content-Type', photo.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  const origin = req.headers.origin;
  if (origin && auth.originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  return res.end(Buffer.from(photo.bytes));
});

app.use(
  '/uploads',
  express.static(dbm.uploadsDir(), {
    maxAge: '7d',
    immutable: true,
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    },
  })
);

const publicDir = path.join(__dirname, 'public');
app.use(
  express.static(publicDir, {
    extensions: ['html'],
    setHeaders(res, filePath) {
      if (filePath.endsWith('.woff2')) {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      } else if (/\.(css|js)$/.test(filePath)) {
        // الملفات دي بتتغير مع كل تحديث، والرابط في index.html بياخد ?v=
        // عشان المتصفح يجيب النسخة الجديدة على طول.
        res.setHeader('Cache-Control', 'public, max-age=604800');
      }
    },
  })
);

// Any other GET shows the app shell; the client router takes it from there.
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'not_found' });
  }
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid_json', message: 'صيغة الطلب غير صحيحة.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'too_large', message: 'الطلب كبير أوي.' });
  }
  console.error('[error]', err && err.message);
  res.status(500).json({ error: 'server_error', message: 'حصل خطأ في السيرفر.' });
});

app.listen(PORT, HOST, () => {
  console.log(`Soony KPI tracker running on http://localhost:${PORT}`);
  console.log(`Database: ${path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'), 'kpi.db')}`);
});

process.on('SIGTERM', () => {
  db.close();
  process.exit(0);
});
