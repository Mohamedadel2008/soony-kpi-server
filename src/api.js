'use strict';

const express = require('express');
const auth = require('./auth');
const dbm = require('./db');
const { hashPassword, verifyPassword } = require('./password');
const { getReason, isCustom, publicReasons, CUSTOM_ID } = require('./reasons');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_NOTE = 200;

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function bad(res, message) {
  return res.status(400).json({ error: 'invalid', message });
}

module.exports = function createApi(db) {
  const router = express.Router();

  /* ------------------------------ قراءة ------------------------------ */

  function snapshot() {
    return {
      members: dbm.listMembers(db),
      entries: dbm.listEntries(db),
      reasons: publicReasons(),
      updatedAt: dbm.getSetting(db, 'updated_at') || new Date().toISOString(),
    };
  }

  router.get('/me', (req, res) => {
    const isAdmin = req.session.role === 'admin';
    res.json({
      role: req.session.role,
      canEdit: isAdmin,
      csrfToken: isAdmin ? req.session.csrf : null,
    });
  });

  router.get('/reasons', (req, res) => {
    res.json({ reasons: publicReasons() });
  });

  router.get('/data', (req, res) => {
    const data = snapshot();
    data.viewer = { role: req.session.role, canEdit: req.session.role === 'admin' };
    res.json(data);
  });

  /* ------------------------------ الدخول ------------------------------ */

  router.post('/auth/login', (req, res) => {
    const key = auth.attemptKey(req);
    if (auth.isThrottled(key)) {
      return res
        .status(429)
        .json({ error: 'throttled', message: 'محاولات كتير. جرّب تاني بعد ربع ساعة.' });
    }
    const password = req.body && req.body.password;
    // نفس الرسالة في كل الحالات: مش بنقول لو كلمة السر غلط ولا حاجة تانية.
    const wrong = () => res.status(401).json({ error: 'invalid', message: 'الدخول غير صحيح.' });
    if (typeof password !== 'string' || password.length === 0 || password.length > 200) {
      auth.recordFailure(key);
      return wrong();
    }
    if (!verifyPassword(password, dbm.getSetting(db, 'admin_password_hash'))) {
      auth.recordFailure(key);
      return wrong();
    }
    auth.clearFailures(key);
    const session = auth.createSession(db, 'admin');
    res.setHeader('Set-Cookie', auth.sessionCookie(session.token, auth.isSecureRequest(req)));
    res.json({ ok: true, role: 'admin', csrfToken: session.csrf, maxAge: session.maxAge });
  });

  router.post('/auth/logout', (req, res) => {
    auth.destroySession(db, req.sessionToken);
    res.setHeader('Set-Cookie', auth.clearCookie(auth.isSecureRequest(req)));
    res.json({ ok: true });
  });

  /* ------------------------- الحماية على كتابة البيانات ------------------------- */

  const adminOnly = [auth.requireAdmin, auth.requireCsrf];

  function touch() {
    dbm.setSetting(db, 'updated_at', new Date().toISOString());
  }

  function validateEntry(body) {
    if (!body || typeof body !== 'object') return { error: 'البيانات ناقصة.' };

    const memberId = typeof body.memberId === 'string' ? body.memberId : '';
    if (!memberId || !dbm.memberExists(db, memberId)) return { error: 'اختار عضو موجود.' };

    const reasonId = typeof body.reasonId === 'string' ? body.reasonId : '';
    const reason = getReason(reasonId);
    if (!reason) return { error: 'اختار بند من قائمة النقاط.' };

    if (!isValidDate(body.date)) return { error: 'التاريخ مش صالح.' };

    const rawNote = typeof body.note === 'string' ? body.note.trim().slice(0, MAX_NOTE) : '';

    if (isCustom(reasonId)) {
      const points = Number(body.points);
      if (!Number.isInteger(points) || points < -1000 || points > 1000) {
        return { error: 'النقاط لازم رقم صحيح بين -1000 و 1000.' };
      }
      if (!rawNote) return { error: 'البند المخصص لازم يتكتب فيه السبب.' };
      return { value: { memberId, reasonId, points, date: body.date, note: rawNote } };
    }

    // البند الثابت: النقاط بتيجي من القائمة، وأي رقم في الطلب بيتجاهل.
    return { value: { memberId, reasonId, points: reason.points, date: body.date, note: rawNote } };
  }

  /* ------------------------------ الحركات ------------------------------ */

  router.post('/admin/entries', ...adminOnly, (req, res) => {
    const parsed = validateEntry(req.body);
    if (parsed.error) return bad(res, parsed.error);
    dbm.createEntry(db, parsed.value);
    touch();
    res.status(201).json(Object.assign({ ok: true }, snapshot()));
  });

  router.put('/admin/entries/:id', ...adminOnly, (req, res) => {
    if (!dbm.getEntry(db, req.params.id)) {
      return res.status(404).json({ error: 'not_found', message: 'الحركة مش موجودة.' });
    }
    const parsed = validateEntry(req.body);
    if (parsed.error) return bad(res, parsed.error);
    dbm.updateEntry(db, req.params.id, parsed.value);
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  router.delete('/admin/entries/:id', ...adminOnly, (req, res) => {
    if (!dbm.deleteEntry(db, req.params.id)) {
      return res.status(404).json({ error: 'not_found', message: 'الحركة مش موجودة.' });
    }
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  /* ------------------------------ الأعضاء ------------------------------ */

  router.post('/admin/members', ...adminOnly, (req, res) => {
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 60) return bad(res, 'اسم العضو مطلوب (أقل من 60 حرف).');
    const color = typeof body.color === 'string' && COLOR_RE.test(body.color) ? body.color.toLowerCase() : '#ff8a1f';
    dbm.createMember(db, { name, color });
    touch();
    res.status(201).json(Object.assign({ ok: true }, snapshot()));
  });

  router.put('/admin/members/:id', ...adminOnly, (req, res) => {
    const body = req.body || {};
    const patch = {};
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 60) return bad(res, 'اسم العضو مطلوب (أقل من 60 حرف).');
      patch.name = name;
    }
    if (body.color !== undefined) {
      if (typeof body.color !== 'string' || !COLOR_RE.test(body.color)) return bad(res, 'اللون مش صالح.');
      patch.color = body.color.toLowerCase();
    }
    if (body.active !== undefined) patch.active = !!body.active;
    if (!dbm.updateMember(db, req.params.id, patch)) {
      return res.status(404).json({ error: 'not_found', message: 'العضو مش موجود.' });
    }
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  router.delete('/admin/members/:id', ...adminOnly, (req, res) => {
    if (!dbm.deleteMember(db, req.params.id)) {
      return res.status(404).json({ error: 'not_found', message: 'العضو مش موجود.' });
    }
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  /* --------------------------- كلمة السر --------------------------- */

  router.post('/admin/password', ...adminOnly, (req, res) => {
    const current = req.body && req.body.current;
    const next = req.body && req.body.next;
    if (typeof current !== 'string' || !verifyPassword(current, dbm.getSetting(db, 'admin_password_hash'))) {
      return res.status(401).json({ error: 'invalid', message: 'كلمة السر الحالية غلط.' });
    }
    if (typeof next !== 'string' || next.length < 8 || next.length > 200) {
      return bad(res, 'كلمة السر الجديدة لازم 8 حروف على الأقل.');
    }
    dbm.setSetting(db, 'admin_password_hash', hashPassword(next));
    // كل الجلسات القديمة بتتلغي، وبنديك جلسة جديدة للمتصفح ده.
    auth.deleteAllSessions(db);
    const session = auth.createSession(db, 'admin');
    res.setHeader('Set-Cookie', auth.sessionCookie(session.token, auth.isSecureRequest(req)));
    res.json({ ok: true, csrfToken: session.csrf });
  });

  /* ----------------------- مسح البيانات التجريبية ----------------------- */

  router.post('/admin/clear-sample', ...adminOnly, (req, res) => {
    dbm.clearSampleData(db);
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  return router;
};

module.exports.CUSTOM_ID = CUSTOM_ID;
