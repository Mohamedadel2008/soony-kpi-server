'use strict';

/**
 * طبقة البيانات. كل حاجة بتتكلم مع SQLite موجودة هنا،
 * عشان لو حبينا نغيّر التخزين بعدين منلمسش المسارات.
 *
 * كل حركة نقاط بتحمل:
 *   - العضو (member_id)
 *   - البند من قائمة النقاط الثابتة (reason_id)
 *   - النقاط زي ما اتسجلت (points) — للسيرفر بند ثابت، وللمخصص بيدخلها المدير
 *   - التاريخ (entry_date)
 *   - السبب/الملاحظة (note)
 *   - وقت التسجيل (created_at)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { hashPassword } = require('./password');
const { CUSTOM_ID } = require('./reasons');

const LEGACY_NOTE = 'حركة مسجّلة قبل تحديث قائمة النقاط';

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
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
  `);

  migrateEntries(db);
  migrateMembers(db);
  migrateSessions(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS periods (
      id              TEXT PRIMARY KEY,
      kind            TEXT NOT NULL,
      period          TEXT NOT NULL,
      closed_at       TEXT NOT NULL,
      total_points    INTEGER NOT NULL,
      entry_count     INTEGER NOT NULL,
      top_member_id   TEXT NOT NULL DEFAULT '',
      top_member_name TEXT NOT NULL DEFAULT '',
      top_points      INTEGER NOT NULL DEFAULT 0,
      payload         TEXT NOT NULL DEFAULT '[]'
    );

    CREATE INDEX IF NOT EXISTS idx_periods_kind ON periods(kind, period);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS photos (
      id         TEXT PRIMARY KEY,
      member_id  TEXT NOT NULL,
      mime       TEXT NOT NULL,
      bytes      BLOB NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      csrf       TEXT NOT NULL,
      role       TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);

  seedSettings(db);
  seedSampleData(db);

  return db;
}

/* ------------------------------------------------------------------ */
/* الترقية من النسخة القديمة                                           */
/* ------------------------------------------------------------------ */

function tableColumns(db, table) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name);
}

function migrateEntries(db) {
  const columns = tableColumns(db, 'entries');
  if (!columns.includes('reason_id')) {
    // كل الحركات القديمة كانت من غير بند، فبتتحول لمخصص
    db.exec(`ALTER TABLE entries ADD COLUMN reason_id TEXT NOT NULL DEFAULT '${CUSTOM_ID}'`);
    console.log('[db] added entries.reason_id — old entries migrated to custom');
  }
  // أي حركة مخصصة من غير سبب مكتوب بتاخد ليبل واضح بدل ما تفضل فاضية
  const filled = db
    .prepare("UPDATE entries SET note = ? WHERE reason_id = 'custom' AND trim(note) = ''")
    .run(LEGACY_NOTE);
  if (filled.changes) console.log(`[db] labelled ${filled.changes} legacy entries as "${LEGACY_NOTE}"`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_entries_reason ON entries(reason_id)');
}

function migrateMembers(db) {
  const columns = tableColumns(db, 'members');
  const add = (name, ddl) => {
    if (columns.includes(name)) return;
    db.exec(`ALTER TABLE members ADD COLUMN ${ddl}`);
    console.log(`[db] added members.${name}`);
  };
  add('role', "role TEXT NOT NULL DEFAULT ''");
  add('photo', "photo TEXT NOT NULL DEFAULT ''");
  add('joined_at', "joined_at TEXT NOT NULL DEFAULT ''");
  add('notes', "notes TEXT NOT NULL DEFAULT ''");
  // هدف الشهر الشخصي لكل عضو. صفر معناها «مفيش هدف»، ومن غير شريط.
  add('month_target', 'month_target INTEGER NOT NULL DEFAULT 0');
}

function uploadsDir() {
  const dir = process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.join(__dirname, '..', 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function migrateSessions(db) {
  const exists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")
    .get();
  if (!exists) return;
  const columns = tableColumns(db, 'sessions');
  // النسخة القديمة كانت بتخزن التوكن نفسه من غير csrf؛ الجلسات دي بتتلغي.
  if (!columns.includes('csrf') || !columns.includes('token_hash')) {
    db.exec('DROP TABLE sessions');
    console.log('[db] old session table dropped — everyone signs in once again');
  }
}

/* ------------------------------------------------------------------ */
/* الإعدادات                                                           */
/* ------------------------------------------------------------------ */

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

  // كلمة سر المدير بتتخزن hash بس (scrypt).
  // مفيش كلمة سر افتراضية مكتوبة في الكود — لازم تتحدد من ADMIN_PASSWORD أول مرة،
  // وإلا بيتولّد واحدة عشوائية والسكربت npm run set-password هو اللي بيغيّرها.
  if (!getSetting(db, 'admin_password_hash')) {
    let initial = process.env.ADMIN_PASSWORD;
    if (!initial) {
      initial = crypto.randomBytes(24).toString('base64url');
      console.warn(
        '[db] مفيش ADMIN_PASSWORD — اتولدت كلمة سر عشوائية ومش هتتعرض.\n' +
          '[db] استخدم `npm run set-password` عشان تحدد كلمة سر المدير.'
      );
    }
    insert.run('admin_password_hash', hashPassword(initial));
  }
}

/* ------------------------------------------------------------------ */
/* بيانات تجريبية لأول تشغيل فقط                                       */
/* ------------------------------------------------------------------ */

const SAMPLE_MEMBERS = [
  { id: 'm-rahma', name: 'رحمة', color: '#ff8a1f' },
  { id: 'm-basant', name: 'بسنت', color: '#ffd27a' },
  { id: 'm-yasmin', name: 'ياسمين', color: '#f7b928' },
  { id: 'm-jana', name: 'جني', color: '#fff3e0' },
];

const SAMPLE_POINTS = {
  'm-rahma': [7, 11, 18, 15, 22, 20, 17],
  'm-basant': [5, 9, 12, 16, 14, 18, 20],
  'm-yasmin': [4, 7, 10, 9, 14, 12, 16],
  'm-jana': [3, 5, 6, 11, 8, 13, 15],
};

const SAMPLE_DATES = [
  '2026-09-20',
  '2026-10-18',
  '2026-11-20',
  '2026-11-27',
  '2026-12-04',
  '2026-12-11',
  '2026-12-17',
];

function seedSampleData(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM members').get();
  if (count > 0) return;

  const insertMember = db.prepare(
    'INSERT INTO members (id, name, color, active, is_sample, created_at) VALUES (?, ?, ?, 1, 1, ?)'
  );
  const insertEntry = db.prepare(
    'INSERT INTO entries (id, member_id, reason_id, points, entry_date, note, is_sample, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)'
  );

  const tx = db.transaction(() => {
    const ts = nowIso();
    for (const member of SAMPLE_MEMBERS) {
      insertMember.run(member.id, member.name, member.color, ts);
    }
    for (const member of SAMPLE_MEMBERS) {
      (SAMPLE_POINTS[member.id] || []).forEach((points, index) => {
        insertEntry.run(
          `e-${member.id}-${index + 1}`,
          member.id,
          CUSTOM_ID,
          points,
          SAMPLE_DATES[index],
          'بيانات تجريبية',
          ts,
          ts
        );
      });
    }
  });
  tx();
  console.log('[db] seeded sample members and entries (safe to clear from the admin page)');
}

/* ------------------------------------------------------------------ */
/* الأعضاء                                                             */
/* ------------------------------------------------------------------ */

function listMembers(db) {
  return db
    .prepare(
      'SELECT id, name, color, active, is_sample, role, photo, joined_at, notes, month_target ' +
        'FROM members ORDER BY active DESC, id ASC'
    )
    .all();
}

function memberExists(db, id) {
  return !!db.prepare('SELECT 1 FROM members WHERE id = ?').get(id);
}

function getMember(db, id) {
  return db
    .prepare(
      'SELECT id, name, color, active, is_sample, role, photo, joined_at, notes, month_target ' +
        'FROM members WHERE id = ?'
    )
    .get(id);
}

function createMember(db, { name, color, role, photo, joinedAt, notes }) {
  const id = newId('m');
  db.prepare(
    'INSERT INTO members (id, name, color, active, is_sample, created_at, role, photo, joined_at, notes) ' +
      'VALUES (?, ?, ?, 1, 0, ?, ?, ?, ?, ?)'
  ).run(id, name, color, nowIso(), role || '', photo || '', joinedAt || '', notes || '');
  return id;
}

function setMemberPhoto(db, id, photo) {
  db.prepare('UPDATE members SET photo = ? WHERE id = ?').run(photo || '', id);
}

function updateMember(db, id, { name, color, active, role, joinedAt, notes, photo, monthTarget }) {
  const current = getMember(db, id);
  if (!current) return false;
  db.prepare(
    'UPDATE members SET name = ?, color = ?, active = ?, role = ?, joined_at = ?, notes = ?, photo = ?, month_target = ? WHERE id = ?'
  ).run(
    name === undefined ? current.name : name,
    color === undefined ? current.color : color,
    active === undefined ? current.active : active ? 1 : 0,
    role === undefined ? current.role : role,
    joinedAt === undefined ? current.joined_at : joinedAt,
    notes === undefined ? current.notes : notes,
    photo === undefined ? current.photo : photo,
    monthTarget === undefined ? current.month_target : monthTarget,
    id
  );
  return true;
}

function deleteMember(db, id) {
  const result = db.prepare('DELETE FROM members WHERE id = ?').run(id);
  return result.changes > 0;
}

/* ------------------------------------------------------------------ */
/* الحركات                                                             */
/* ------------------------------------------------------------------ */

function listEntries(db) {
  return db
    .prepare(
      'SELECT id, member_id, reason_id, points, entry_date, note, is_sample, created_at, updated_at ' +
        'FROM entries ORDER BY entry_date ASC, created_at ASC, id ASC'
    )
    .all();
}

function getEntry(db, id) {
  return db
    .prepare(
      'SELECT id, member_id, reason_id, points, entry_date, note, is_sample, created_at, updated_at ' +
        'FROM entries WHERE id = ?'
    )
    .get(id);
}

function createEntry(db, { memberId, reasonId, points, date, note }) {
  const id = newId('e');
  const ts = nowIso();
  db.prepare(
    'INSERT INTO entries (id, member_id, reason_id, points, entry_date, note, is_sample, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)'
  ).run(id, memberId, reasonId, points, date, note || '', ts, ts);
  return id;
}

function updateEntry(db, id, { memberId, reasonId, points, date, note }) {
  const current = getEntry(db, id);
  if (!current) return false;
  db.prepare(
    'UPDATE entries SET member_id = ?, reason_id = ?, points = ?, entry_date = ?, note = ?, updated_at = ? ' +
      'WHERE id = ?'
  ).run(
    memberId === undefined ? current.member_id : memberId,
    reasonId === undefined ? current.reason_id : reasonId,
    points === undefined ? current.points : points,
    date === undefined ? current.entry_date : date,
    note === undefined ? current.note : note,
    nowIso(),
    id
  );
  return true;
}

function deleteEntry(db, id) {
  return db.prepare('DELETE FROM entries WHERE id = ?').run(id).changes > 0;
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

/* ------------------------------------------------------------------ */
/* صور الأعضاء — متخزنة في قاعدة البيانات نفسها                        */
/* ------------------------------------------------------------------ */

function savePhoto(db, id, memberId, mime, bytes) {
  db.prepare('INSERT INTO photos (id, member_id, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    memberId,
    mime,
    bytes,
    new Date().toISOString()
  );
}

function getPhoto(db, id) {
  return db.prepare('SELECT id, member_id, mime, bytes FROM photos WHERE id = ?').get(id) || null;
}

function deletePhoto(db, id) {
  if (!id) return;
  db.prepare('DELETE FROM photos WHERE id = ?').run(id);
}

function deleteMemberPhotos(db, memberId) {
  db.prepare('DELETE FROM photos WHERE member_id = ?').run(memberId);
}

module.exports = {
  savePhoto,
  getPhoto,
  deletePhoto,
  deleteMemberPhotos,
  getMember,
  setMemberPhoto,
  uploadsDir,
  initDb,
  getSetting,
  setSetting,
  listMembers,
  memberExists,
  createMember,
  updateMember,
  deleteMember,
  listEntries,
  getEntry,
  createEntry,
  updateEntry,
  deleteEntry,
  clearSampleData,
  LEGACY_NOTE,
};
