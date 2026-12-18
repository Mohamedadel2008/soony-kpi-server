'use strict';

const express = require('express');
const auth = require('./auth');
const { getSetting, setSetting, replaceData, clearSampleData } = require('./db');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function bad(res, message) {
  return res.status(400).json({ error: 'invalid', message: message });
}

module.exports = function createApi(db) {
  const router = express.Router();

  const selectMembers = db.prepare(
    'SELECT id, name, color, active, is_sample FROM members ORDER BY active DESC, id ASC'
  );
  const selectEntries = db.prepare(
    'SELECT id, member_id, points, entry_date, note, is_sample FROM entries ORDER BY entry_date ASC, id ASC'
  );

  /* ----------------------------- الجلسة ----------------------------- */

  router.get('/me', (req, res) => {
    res.json({ role: req.session.role, canEdit: req.session.role === 'admin' });
  });

  router.post('/auth/login', (req, res) => {
    const key = req.ip || 'unknown';
    if (auth.isThrottled(key)) {
      return res
        .status(429)
        .json({ error: 'throttled', message: 'محاولات كثيرة. جرّب تاني بعد 10 دقايق.' });
    }
    const password = req.body && req.body.password;
    if (typeof password !== 'string' || password.length === 0) {
      return bad(res, 'اكتب كلمة السر.');
    }
    if (!auth.verifyPassword(password, getSetting(db, 'admin_password_hash'))) {
      auth.recordFailure(key);
      return res.status(401).json({ error: 'invalid', message: 'كلمة السر غلط.' });
    }
    auth.clearFailures(key);
    const session = auth.createSession(db, 'admin');
    res.setHeader('Set-Cookie', auth.sessionCookie(session.token, session.maxAge));
    res.json({ ok: true, role: 'admin' });
  });

  router.post('/auth/logout', (req, res) => {
    if (req.session && req.session.token) auth.destroySession(db, req.session.token);
    res.setHeader('Set-Cookie', auth.clearCookie());
    res.json({ ok: true });
  });

  /* ----------------------------- القراءة ----------------------------- */

  router.get('/data', (req, res) => {
    res.json({
      members: selectMembers.all(),
      entries: selectEntries.all(),
      updatedAt: getSetting(db, 'updated_at') || new Date().toISOString(),
      viewer: { role: req.session.role, canEdit: req.session.role === 'admin' },
    });
  });

  /* ------------------------ حفظ كل البيانات ------------------------ */

  router.post('/admin/data', auth.requireAdmin, (req, res) => {
    const body = req.body || {};
    const members = body.members;
    const entries = body.entries;
    if (!Array.isArray(members) || !Array.isArray(entries)) {
      return bad(res, 'البيانات ناقصة.');
    }
    if (members.length > 200 || entries.length > 20000) {
      return bad(res, 'عدد الأعضاء أو الحركات أكبر من المسموح.');
    }

    const cleanMembers = [];
    const seenMembers = new Set();
    for (const m of members) {
      if (!m || typeof m.id !== 'string' || !ID_RE.test(m.id)) return bad(res, 'معرّف عضو غير صالح.');
      if (seenMembers.has(m.id)) return bad(res, 'فيه عضو مكرر.');
      seenMembers.add(m.id);
      const name = typeof m.name === 'string' ? m.name.trim() : '';
      if (!name || name.length > 60) return bad(res, 'اسم العضو مطلوب (أقل من 60 حرف).');
      const color = typeof m.color === 'string' && COLOR_RE.test(m.color) ? m.color.toLowerCase() : '#ff8a1f';
      cleanMembers.push({ id: m.id, name: name, color: color, active: m.active !== false, is_sample: !!m.is_sample });
    }

    const cleanEntries = [];
    const seenEntries = new Set();
    for (const e of entries) {
      if (!e || typeof e.id !== 'string' || !ID_RE.test(e.id)) return bad(res, 'معرّف حركة غير صالح.');
      if (seenEntries.has(e.id)) return bad(res, 'فيه حركة مكررة.');
      seenEntries.add(e.id);
      if (!seenMembers.has(e.memberId)) return bad(res, 'الحركة مربوطة بعضو مش موجود.');
      const points = Number(e.points);
      if (!Number.isInteger(points) || points < -1000 || points > 1000) {
        return bad(res, 'النقاط لازم رقم صحيح بين -1000 و 1000.');
      }
      if (!isValidDate(e.date)) return bad(res, 'تاريخ الحركة مش صالح.');
      const note = typeof e.note === 'string' ? e.note.trim().slice(0, 200) : '';
      cleanEntries.push({
        id: e.id,
        memberId: e.memberId,
        points: points,
        date: e.date,
        note: note,
        is_sample: !!e.is_sample,
      });
    }

    replaceData(db, cleanMembers, cleanEntries);
    setSetting(db, 'updated_at', new Date().toISOString());
    res.json({ ok: true, members: selectMembers.all(), entries: selectEntries.all() });
  });

  /* --------------------------- كلمة السر --------------------------- */

  router.post('/admin/password', auth.requireAdmin, (req, res) => {
    const current = req.body && req.body.current;
    const next = req.body && req.body.next;
    if (typeof current !== 'string' || !auth.verifyPassword(current, getSetting(db, 'admin_password_hash'))) {
      return res.status(401).json({ error: 'invalid', message: 'كلمة السر الحالية غلط.' });
    }
    if (typeof next !== 'string' || next.length < 8) {
      return bad(res, 'كلمة السر الجديدة لازم 8 حروف على الأقل.');
    }
    setSetting(db, 'admin_password_hash', auth.hashPassword(next));
    res.json({ ok: true });
  });

  /* ----------------------- مسح البيانات التجريبية ----------------------- */

  router.post('/admin/clear-sample', auth.requireAdmin, (req, res) => {
    clearSampleData(db);
    setSetting(db, 'updated_at', new Date().toISOString());
    res.json({ ok: true, members: selectMembers.all(), entries: selectEntries.all() });
  });

  return router;
};
