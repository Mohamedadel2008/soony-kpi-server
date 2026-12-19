'use strict';

/**
 * الشهور والأيام كفترات مستقلة.
 *
 * - كل شهر بيتقفل لوحده، وكل يوم بيتقفل لوحده، وبيتسجلوا في جدول periods.
 * - مفيش اعتماد على cron: بنحسب الفترات المقفولة من تواريخ الحركات نفسها،
 *   فأي فتحة (جهاز نايم، إعادة تشغيل، نت قطع) بتتعوّض أول ما السيرفر يشتغل.
 * - الكتابة idempotent: نفس الفترة بتتحدث لو دخلت فيها حركة متأخرة.
 * - المنطقة الزمنية: Africa/Cairo.
 */

const TZ = 'Africa/Cairo';

function todayInTz(now) {
  const d = now instanceof Date ? now : new Date();
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function currentPeriods(now) {
  const day = todayInTz(now);
  return { day, month: day.slice(0, 7) };
}

function periodId(kind, period) {
  return `${kind}:${period}`;
}

function perMember(rows, members) {
  const totals = new Map();
  members.forEach((m) => totals.set(m.id, 0));
  rows.forEach((r) => totals.set(r.member_id, (totals.get(r.member_id) || 0) + r.points));
  return members.map((m) => ({ id: m.id, name: m.name, points: totals.get(m.id) || 0 }));
}

function summarize(rows, members) {
  const list = perMember(rows, members);
  const total = rows.reduce((sum, r) => sum + r.points, 0);
  let top = null;
  list.forEach((m) => {
    if (!top || m.points > top.points) top = m;
  });
  return { total, count: rows.length, top, list };
}

/** يقفل كل يوم وشهر خلص، ويحدّث اللي اتقفل قبل كده لو دخلت فيه حركة. */
function rollover(db, now) {
  const { day, month } = currentPeriods(now);
  const members = db.prepare('SELECT id, name FROM members ORDER BY name').all();
  const dates = db
    .prepare('SELECT DISTINCT entry_date AS d FROM entries')
    .all()
    .map((r) => r.d);

  const upsert = db.prepare(`
    INSERT INTO periods (id, kind, period, closed_at, total_points, entry_count, top_member_id, top_member_name, top_points, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      closed_at = excluded.closed_at,
      total_points = excluded.total_points,
      entry_count = excluded.entry_count,
      top_member_id = excluded.top_member_id,
      top_member_name = excluded.top_member_name,
      top_points = excluded.top_points,
      payload = excluded.payload
  `);

  const closedAt = new Date().toISOString();
  const write = (kind, period, rows) => {
    const s = summarize(rows, members);
    upsert.run(
      periodId(kind, period),
      kind,
      period,
      closedAt,
      s.total,
      s.count,
      s.top ? s.top.id : '',
      s.top ? s.top.name : '',
      s.top ? s.top.points : 0,
      JSON.stringify(s.list)
    );
  };

  const days = new Set(dates.filter((d) => d < day));
  days.forEach((d) => write('day', d, db.prepare('SELECT member_id, points FROM entries WHERE entry_date = ?').all(d)));

  const months = new Set(dates.filter((d) => d.slice(0, 7) < month).map((d) => d.slice(0, 7)));
  months.forEach((m) =>
    write('month', m, db.prepare("SELECT member_id, points FROM entries WHERE substr(entry_date, 1, 7) = ?").all(m))
  );

  // لو كل حركات يوم أو شهر اتشالت، السجل المقفول بيتشال معاها.
  db.prepare(
    "DELETE FROM periods WHERE kind = 'day' AND NOT EXISTS (SELECT 1 FROM entries WHERE entry_date = periods.period)"
  ).run();
  db.prepare(
    "DELETE FROM periods WHERE kind = 'month' AND NOT EXISTS (SELECT 1 FROM entries WHERE substr(entry_date, 1, 7) = periods.period)"
  ).run();

  return { days: days.size, months: months.size };
}

function listPeriods(db, kind) {
  return db
    .prepare(
      'SELECT id, kind, period, closed_at, total_points, entry_count, top_member_id, top_member_name, top_points FROM periods WHERE kind = ? ORDER BY period DESC'
    )
    .all(kind);
}

function getPeriod(db, id) {
  const row = db.prepare('SELECT * FROM periods WHERE id = ?').get(id);
  if (!row) return null;
  let members = [];
  try {
    members = JSON.parse(row.payload || '[]');
  } catch (err) {
    members = [];
  }
  return Object.assign({}, row, { members });
}

module.exports = { TZ, todayInTz, currentPeriods, periodId, rollover, listPeriods, getPeriod };
