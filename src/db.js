'use strict';

/**
 * طبقة البيانات. كل حاجة بتتكلم مع SQLite موجودة هنا،
 * عشان لو حبينا نغيّر التخزين بعدين منلمسش المسارات.
 */

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { hashPassword } = require('./auth');

const DEFAULT_ADMIN_PASSWORD = 'CHANGED_PASSWORD';

function nowIso() {
  return new Date().toISOString();
}

function initDb() {
  const dataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(__dirname, '..', 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const dbFile = path.join(dataDir, 'kpi.db');
  const db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS members (
      id         TEXT PRIMARY KEY,
      name       TEXT    NOT NULL,
      color      TEXT    NOT NULL DEFAULT '#ff8a1f',
      active     INTEGER NOT NULL DEFAULT 1,
      is_sample  INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entries (
      id         TEXT PRIMARY KEY,
      member_id  TEXT    NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      points     INTEGER NOT NULL,
      entry_date TEXT    NOT NULL,
      note       TEXT    NOT NULL DEFAULT '',
      is_sample  INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL,
      updated_at TEXT    NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_entries_date   ON entries(entry_date);
    CREATE INDEX IF NOT EXISTS idx_entries_member ON entries(member_id);

    CREATE TABLE IF NOT EXISTS sessions (
      token      TEXT PRIMARY KEY,
      role       TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);

  seedSettings(db);
  seedSampleData(db);

  return db;
}

function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function seedSettings(db) {
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');

  // كلمة سر المدير بتتخزن hash بس (scrypt). بتتقري من ADMIN_PASSWORD أول مرة بس.
  if (!getSetting(db, 'admin_password_hash')) {
    const initial = process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;
    insert.run('admin_password_hash', hashPassword(initial));
    console.log('[db] seeded the initial admin password hash');
  }
}

const SAMPLE_MEMBERS = [
  {
    "id": "m-rahma",
    "name": "رحمة",
    "color": "#ff8a1f",
    "active": true,
    "sample": true
  },
  {
    "id": "m-basant",
    "name": "بسنت",
    "color": "#ffd27a",
    "active": true,
    "sample": true
  },
  {
    "id": "m-yasmin",
    "name": "ياسمين",
    "color": "#f7b928",
    "active": true,
    "sample": true
  },
  {
    "id": "m-jana",
    "name": "جني",
    "color": "#fff3e0",
    "active": true,
    "sample": true
  }
];

const SAMPLE_ENTRIES = [
  {
    "id": "e-rahma-1",
    "memberId": "m-rahma",
    "points": 7,
    "date": "2026-09-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-rahma-2",
    "memberId": "m-rahma",
    "points": 11,
    "date": "2026-10-18",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-rahma-3",
    "memberId": "m-rahma",
    "points": 18,
    "date": "2026-11-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-rahma-4",
    "memberId": "m-rahma",
    "points": 15,
    "date": "2026-11-27",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-rahma-5",
    "memberId": "m-rahma",
    "points": 22,
    "date": "2026-12-04",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-rahma-6",
    "memberId": "m-rahma",
    "points": 20,
    "date": "2026-12-11",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-rahma-7",
    "memberId": "m-rahma",
    "points": 17,
    "date": "2026-12-17",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-1",
    "memberId": "m-basant",
    "points": 5,
    "date": "2026-09-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-2",
    "memberId": "m-basant",
    "points": 9,
    "date": "2026-10-18",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-3",
    "memberId": "m-basant",
    "points": 12,
    "date": "2026-11-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-4",
    "memberId": "m-basant",
    "points": 16,
    "date": "2026-11-27",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-5",
    "memberId": "m-basant",
    "points": 14,
    "date": "2026-12-04",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-6",
    "memberId": "m-basant",
    "points": 18,
    "date": "2026-12-11",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-basant-7",
    "memberId": "m-basant",
    "points": 20,
    "date": "2026-12-17",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-1",
    "memberId": "m-yasmin",
    "points": 4,
    "date": "2026-09-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-2",
    "memberId": "m-yasmin",
    "points": 7,
    "date": "2026-10-18",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-3",
    "memberId": "m-yasmin",
    "points": 10,
    "date": "2026-11-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-4",
    "memberId": "m-yasmin",
    "points": 9,
    "date": "2026-11-27",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-5",
    "memberId": "m-yasmin",
    "points": 14,
    "date": "2026-12-04",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-6",
    "memberId": "m-yasmin",
    "points": 12,
    "date": "2026-12-11",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-yasmin-7",
    "memberId": "m-yasmin",
    "points": 16,
    "date": "2026-12-17",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-1",
    "memberId": "m-jana",
    "points": 3,
    "date": "2026-09-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-2",
    "memberId": "m-jana",
    "points": 5,
    "date": "2026-10-18",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-3",
    "memberId": "m-jana",
    "points": 6,
    "date": "2026-11-20",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-4",
    "memberId": "m-jana",
    "points": 11,
    "date": "2026-11-27",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-5",
    "memberId": "m-jana",
    "points": 8,
    "date": "2026-12-04",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-6",
    "memberId": "m-jana",
    "points": 13,
    "date": "2026-12-11",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  },
  {
    "id": "e-jana-7",
    "memberId": "m-jana",
    "points": 15,
    "date": "2026-12-17",
    "note": "بيانات تجريبية",
    "sample": true,
    "createdAt": "2026-12-18T09:00:00.000Z"
  }
];

function seedSampleData(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM members').get();
  if (count > 0) return;

  const insertMember = db.prepare(
    'INSERT INTO members (id, name, color, active, is_sample, created_at) VALUES (?, ?, ?, 1, 1, ?)'
  );
  const insertEntry = db.prepare(
    'INSERT INTO entries (id, member_id, points, entry_date, note, is_sample, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
  );

  const tx = db.transaction(() => {
    const ts = nowIso();
    for (const member of SAMPLE_MEMBERS) {
      insertMember.run(member.id, member.name, member.color, ts);
    }
    for (const entry of SAMPLE_ENTRIES) {
      insertEntry.run(entry.id, entry.memberId, entry.points, entry.date, entry.note || '', entry.createdAt || ts, ts);
    }
  });
  tx();
  console.log('[db] seeded sample members and entries (safe to clear from the admin page)');
}

/** استبدال كل الأعضاء والحركات مرة واحدة في transaction. */
function replaceData(db, members, entries) {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM entries').run();
    db.prepare('DELETE FROM members').run();
    const ts = nowIso();
    const insertMember = db.prepare(
      'INSERT INTO members (id, name, color, active, is_sample, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertEntry = db.prepare(
      'INSERT INTO entries (id, member_id, points, entry_date, note, is_sample, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const m of members) {
      insertMember.run(m.id, m.name, m.color, m.active ? 1 : 0, m.is_sample ? 1 : 0, ts);
    }
    for (const e of entries) {
      insertEntry.run(e.id, e.memberId, e.points, e.date, e.note || '', e.is_sample ? 1 : 0, ts, ts);
    }
  });
  tx();
}

function clearSampleData(db) {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM entries WHERE is_sample = 1').run();
    db.prepare(
      'UPDATE members SET is_sample = 0 WHERE is_sample = 1 ' +
        'AND EXISTS (SELECT 1 FROM entries e WHERE e.member_id = members.id)'
    ).run();
    db.prepare(
      'DELETE FROM members WHERE is_sample = 1 ' +
        'AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.member_id = members.id)'
    ).run();
  });
  tx();
}

module.exports = {
  initDb,
  getSetting,
  setSetting,
  replaceData,
  clearSampleData,
  DEFAULT_ADMIN_PASSWORD,
};
