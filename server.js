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
 *   ADMIN_PASSWORD  first-run admin password (only used when the DB is empty)
 *   TEAM_VIEW_CODE  first-run team read-only code (only used when the DB is empty)
 *   COOKIE_SECURE   set to 1 when the site runs behind HTTPS
 */

const path = require('path');
const express = require('express');
const { initDb } = require('./src/db');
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
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'"
  );
  next();
});

app.use(express.json({ limit: '200kb' }));
app.use(auth.attachSession(db));
app.use('/api', createApi(db));

const publicDir = path.join(__dirname, 'public');
app.use(
  express.static(publicDir, {
    extensions: ['html'],
    setHeaders(res, filePath) {
      if (filePath.endsWith('.woff2')) {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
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
