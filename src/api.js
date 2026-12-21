'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const auth = require('./auth');
const dbm = require('./db');
const periods = require('./periods');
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

  let lastRollover = 0;
  function ensurePeriods(force) {
    const now = Date.now();
    if (!force && now - lastRollover < 30000) return;
    lastRollover = now;
    try {
      periods.rollover(db);
    } catch (err) {
      console.warn('[periods] rollover failed', err && err.message);
    }
  }

  function snapshot() {
    ensurePeriods(false);
    const current = periods.currentPeriods();
    return {
      members: dbm.listMembers(db),
      entries: dbm.listEntries(db),
      reasons: publicReasons(),
      target: Number(dbm.getSetting(db, 'month_target') || 0) || 0,
      currentMonth: current.month,
      currentDay: current.day,
      months: periods.listPeriods(db, 'month'),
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

  router.get('/periods', (req, res) => {
    ensurePeriods(true);
    res.json({
      months: periods.listPeriods(db, 'month'),
      days: periods.listPeriods(db, 'day'),
      currentMonth: periods.currentPeriods().month,
    });
  });

  router.get('/periods/:id', (req, res) => {
    ensurePeriods(true);
    const row = periods.getPeriod(db, String(req.params.id));
    if (!row) return res.status(404).json({ error: 'not_found', message: 'الفترة مش موجودة.' });
    const entries =
      row.kind === 'month'
        ? db.prepare("SELECT * FROM entries WHERE substr(entry_date, 1, 7) = ? ORDER BY entry_date DESC, created_at DESC").all(row.period)
        : db.prepare('SELECT * FROM entries WHERE entry_date = ? ORDER BY created_at DESC').all(row.period);
    res.json({ period: row, entries });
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
    ensurePeriods(true);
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

  /* --------------------------- بروفايل عضو --------------------------- */

  router.get('/members/:id/profile', (req, res) => {
    const member = dbm.getMember(db, req.params.id);
    if (!member) return res.status(404).json({ error: 'not_found', message: 'العضو مش موجود.' });
    const entries = db
      .prepare(
        'SELECT id, member_id, reason_id, points, entry_date, note, created_at ' +
          'FROM entries WHERE member_id = ? ORDER BY entry_date DESC, created_at DESC LIMIT 60'
      )
      .all(member.id);
    const totals = db
      .prepare('SELECT COALESCE(SUM(points), 0) AS total, COUNT(*) AS count FROM entries WHERE member_id = ?')
      .get(member.id);
    res.json({ member, entries, total: totals.total, count: totals.count });
  });

  /* ------------------------------ الأعضاء ------------------------------ */

  router.post('/admin/members', ...adminOnly, (req, res) => {
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 60) return bad(res, 'اسم العضو مطلوب (أقل من 60 حرف).');
    const color = typeof body.color === 'string' && COLOR_RE.test(body.color) ? body.color.toLowerCase() : '#ff8a1f';
    const role = typeof body.role === 'string' ? body.role.trim().slice(0, 60) : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 400) : '';
    const joinedAt = typeof body.joinedAt === 'string' && isValidDate(body.joinedAt) ? body.joinedAt : '';
    dbm.createMember(db, { name, color, role, notes, joinedAt });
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
    if (body.role !== undefined) {
      if (typeof body.role !== 'string' || body.role.length > 60) return bad(res, 'المسمى مش صالح.');
      patch.role = body.role.trim();
    }
    if (body.notes !== undefined) {
      if (typeof body.notes !== 'string' || body.notes.length > 400) return bad(res, 'الملاحظات طويلة.');
      patch.notes = body.notes.trim();
    }
    if (body.joinedAt !== undefined) {
      if (body.joinedAt !== '' && !isValidDate(body.joinedAt)) return bad(res, 'تاريخ الانضمام مش صالح.');
      patch.joinedAt = body.joinedAt;
    }
    if (body.monthTarget !== undefined) {
      const raw = body.monthTarget;
      const value = raw === '' || raw === null ? 0 : Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > 100000 || !Number.isInteger(value)) {
        return bad(res, 'هدف العضو لازم يكون رقم صحيح من 0 لـ 100000.');
      }
      patch.monthTarget = value;
    }
    if (!dbm.updateMember(db, req.params.id, patch)) {
      return res.status(404).json({ error: 'not_found', message: 'العضو مش موجود.' });
    }
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  router.delete('/admin/members/:id', ...adminOnly, (req, res) => {
    const member = dbm.getMember(db, req.params.id);
    if (!member || !dbm.deleteMember(db, req.params.id)) {
      return res.status(404).json({ error: 'not_found', message: 'العضو مش موجود.' });
    }
    clearMemberPhoto(member);
    dbm.deleteMemberPhotos(db, member.id);
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
  });

  /* ----------------------------- الصورة ----------------------------- */

  const PHOTO_MAX = 420 * 1024;

  function sniffImage(buf) {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
    return null;
  }

  // صور قديمة اتخزنت كملفات على الديسك — بنمسحها لو لسه موجودة.
  function removePhotoFile(photo) {
    if (!photo || !photo.startsWith('/uploads/')) return;
    const name = path.basename(photo);
    if (name.startsWith('p/')) return;
    const file = path.join(dbm.uploadsDir(), name);
    fs.promises.unlink(file).catch(() => {});
  }

  function photoIdFromUrl(url) {
    const match = /^\/uploads\/p\/([A-Za-z0-9_-]+)$/.exec(String(url || ''));
    return match ? match[1] : '';
  }

  function clearMemberPhoto(member) {
    const id = photoIdFromUrl(member.photo);
    if (id) dbm.deletePhoto(db, id);
    removePhotoFile(member.photo);
    dbm.setMemberPhoto(db, member.id, '');
  }

  // الصورة بتوصل من المتصفح مصغّرة (400px) كـ data URL، والسيرفر بيتأكد من النوع والحجم.
  router.post('/admin/members/:id/photo', ...adminOnly, (req, res) => {
    const member = dbm.getMember(db, req.params.id);
    if (!member) return res.status(404).json({ error: 'not_found', message: 'العضو مش موجود.' });
    const data = req.body && req.body.data;
    if (data === null || data === '') {
      clearMemberPhoto(member);
      touch();
      return res.json(Object.assign({ ok: true, photo: '' }, snapshot()));
    }
    if (typeof data !== 'string') return bad(res, 'صورة غير صالحة.');
    const match = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
    if (!match) return bad(res, 'الصورة لازم تكون JPG أو PNG أو WebP.');
    const buf = Buffer.from(match[1], 'base64');
    if (buf.length > PHOTO_MAX) return bad(res, 'الصورة كبيرة — خليها أقل من 400 كيلو.');
    const ext = sniffImage(buf);
    if (!ext) return bad(res, 'الملف مش صورة صالحة.');
    // الصورة بتتخزن في قاعدة البيانات نفسها، عشان تفضل موجودة بعد أي إعادة تشغيل.
    const photoId = `${member.id.replace(/[^A-Za-z0-9_-]/g, '')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : 'image/webp';
    dbm.savePhoto(db, photoId, member.id, mime, buf);
    const previous = photoIdFromUrl(member.photo);
    if (previous) dbm.deletePhoto(db, previous);
    removePhotoFile(member.photo);
    const url = `/uploads/p/${photoId}`;
    dbm.setMemberPhoto(db, member.id, url);
    touch();
    res.json(Object.assign({ ok: true, photo: url }, snapshot()));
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

  /* ------------------------------ الإعدادات ------------------------------ */

  router.post('/admin/settings', ...adminOnly, (req, res) => {
    const body = req.body || {};
    if (body.target !== undefined) {
      const raw = body.target;
      const value = raw === '' || raw === null ? 0 : Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > 100000) {
        return bad(res, 'الهدف لازم يكون رقم من 0 لـ 100000.');
      }
      dbm.setSetting(db, 'month_target', String(Math.round(value)));
    }
    touch();
    res.json(Object.assign({ ok: true }, snapshot()));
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
