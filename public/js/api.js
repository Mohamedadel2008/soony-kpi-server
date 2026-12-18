/* =========================================================
   api.js — كل الكلام مع السيرفر في مكان واحد.
   البيانات محفوظة في SQLite على السيرفر، وكلمة سر المدير بتتحقق هناك.
   ========================================================= */

(function () {
  const base = (window.SITE_CONFIG && window.SITE_CONFIG.apiBase) || '/api';

  async function request(path, options) {
    const opts = Object.assign({ credentials: 'same-origin', headers: {} }, options || {});
    if (opts.body !== undefined && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    let response;
    try {
      response = await fetch(base + path, opts);
    } catch (e) {
      const err = new Error('مش قادر أوصل للسيرفر. اتأكد من النت وجرّب تاني.');
      err.status = 0;
      throw err;
    }
    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (e) {
        payload = null;
      }
    }
    if (!response.ok) {
      const err = new Error((payload && payload.message) || 'حصل خطأ في السيرفر.');
      err.status = response.status;
      err.code = payload && payload.error;
      throw err;
    }
    return payload || {};
  }

  /* ------------------------------ قراءة ------------------------------ */

  async function load() {
    const payload = await request('/data');
    const members = (payload.members || []).map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      active: m.active !== 0 && m.active !== false,
      sample: !!m.is_sample,
    }));
    const entries = (payload.entries || []).map((e) => ({
      id: e.id,
      memberId: e.member_id,
      points: e.points,
      date: e.entry_date,
      note: e.note || '',
      sample: !!e.is_sample,
    }));
    return {
      version: 1,
      updatedAt: payload.updatedAt || new Date().toISOString(),
      members: members,
      entries: entries,
      viewer: payload.viewer || null,
    };
  }

  /* ------------------------------ كتابة ------------------------------ */

  async function save(data) {
    const members = (data.members || []).map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      active: m.active !== false,
      is_sample: !!m.sample,
    }));
    const entries = (data.entries || []).map((e) => ({
      id: e.id,
      memberId: e.memberId,
      points: e.points,
      date: e.date,
      note: e.note || '',
      is_sample: !!e.sample,
    }));
    await request('/admin/data', { method: 'POST', body: { members: members, entries: entries } });
  }

  /* ---------------------------- الجلسة ---------------------------- */

  async function me() {
    return request('/me');
  }

  async function login(password) {
    return request('/auth/login', { method: 'POST', body: { password: String(password || '') } });
  }

  async function logout() {
    return request('/auth/logout', { method: 'POST' });
  }

  async function changePassword(current, next) {
    return request('/admin/password', {
      method: 'POST',
      body: { current: String(current || ''), next: String(next || '') },
    });
  }

  async function clearSample() {
    return request('/admin/clear-sample', { method: 'POST' });
  }

  window.API = { load, save, me, login, logout, changePassword, clearSample, request };
})();
