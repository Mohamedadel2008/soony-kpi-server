/* =========================================================
   api.js — كل الكلام مع السيرفر في مكان واحد.
   البيانات محفوظة في SQLite على السيرفر، والصلاحيات بتتحقق هناك.
   ========================================================= */

(function () {
  const base = (window.SITE_CONFIG && window.SITE_CONFIG.apiBase) || '/api';

  // توكن CSRF بيجي من السيرفر بعد الدخول، وبيتبعت مع كل طلب بيكتب بيانات.
  let csrfToken = null;

  function setCsrf(token) {
    csrfToken = token || null;
  }

  async function request(path, options) {
    const opts = Object.assign({ credentials: 'include', headers: {} }, options || {});
    const method = String(opts.method || 'GET').toUpperCase();

    if (opts.body !== undefined && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    if (method !== 'GET' && method !== 'HEAD' && csrfToken) {
      opts.headers['X-CSRF-Token'] = csrfToken;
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
      let message = payload && payload.message;
      if (!message) {
        if (response.status === 413) message = 'الصورة كبيرة — خليها أقل من 400 كيلو وجرّب تاني.';
        else if (response.status === 401) message = 'لازم تسجل دخول كمدير.';
        else if (response.status === 403) message = 'الطلب اترفض. سجّل دخول تاني وجرّب.';
        else if (response.status >= 500) message = 'السيرفر وقع وهو بيحفظ. جرّب تاني بعد شوية.';
        else message = `السيرفر رجّع خطأ (${response.status}). جرّب تاني.`;
      }
      const err = new Error(message);
      err.status = response.status;
      err.code = payload && payload.error;
      if (response.status === 401 || response.status === 403) csrfToken = null;
      throw err;
    }
    return payload || {};
  }

  /* ------------------------------ قراءة ------------------------------ */

  function normalize(payload) {
    const members = (payload.members || []).map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      active: m.active !== 0 && m.active !== false,
      sample: !!m.is_sample,
      role: m.role || '',
      photo: m.photo || '',
      joinedAt: m.joined_at || '',
      notes: m.notes || '',
      monthTarget: Number(m.month_target || 0) || 0,
    }));
    const entries = (payload.entries || []).map((e) => ({
      id: e.id,
      memberId: e.member_id,
      reasonId: e.reason_id || 'custom',
      points: e.points,
      date: e.entry_date,
      note: e.note || '',
      sample: !!e.is_sample,
      createdAt: e.created_at || null,
    }));
    const reasons = (payload.reasons || []).map((r) => ({
      id: r.id,
      label: r.label,
      points: r.points,
      custom: !!r.custom,
    }));
    return {
      version: 2,
      updatedAt: payload.updatedAt || new Date().toISOString(),
      members: members,
      entries: entries,
      reasons: reasons,
      target: Number(payload.target || 0) || 0,
      currentMonth: payload.currentMonth || '',
      currentDay: payload.currentDay || '',
      months: payload.months || [],
      viewer: payload.viewer || null,
    };
  }

  async function load() {
    return normalize(await request('/data'));
  }

  /* ------------------------------ الجلسة ------------------------------ */

  async function me() {
    const payload = await request('/me');
    if (payload && payload.csrfToken) setCsrf(payload.csrfToken);
    return payload;
  }

  async function login(password) {
    const payload = await request('/auth/login', {
      method: 'POST',
      body: { password: String(password || '') },
    });
    setCsrf(payload.csrfToken);
    return payload;
  }

  async function logout() {
    try {
      await request('/auth/logout', { method: 'POST' });
    } finally {
      setCsrf(null);
    }
  }

  /* ------------------------------ الحركات ------------------------------ */

  const applySnapshot = (payload) => normalize(payload);

  function addEntry(entry) {
    return request('/admin/entries', { method: 'POST', body: entry }).then(applySnapshot);
  }

  function updateEntry(id, entry) {
    return request(`/admin/entries/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: entry,
    }).then(applySnapshot);
  }

  function deleteEntry(id) {
    return request(`/admin/entries/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(applySnapshot);
  }

  /* ------------------------------ الأعضاء ------------------------------ */

  function addMember(member) {
    return request('/admin/members', { method: 'POST', body: member }).then(applySnapshot);
  }

  function updateMember(id, member) {
    return request(`/admin/members/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: member,
    }).then(applySnapshot);
  }

  function memberPhoto(id, data) {
    return request(`/admin/members/${encodeURIComponent(id)}/photo`, {
      method: 'POST',
      body: { data },
    }).then(applySnapshot);
  }

  function period(id) {
    return request(`/periods/${encodeURIComponent(id)}`);
  }

  function memberProfile(id) {
    return request(`/members/${encodeURIComponent(id)}/profile`);
  }

  function deleteMember(id) {
    return request(`/admin/members/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(applySnapshot);
  }

  /* ------------------------------ إعدادات ------------------------------ */

  async function changePassword(current, next) {
    const payload = await request('/admin/password', {
      method: 'POST',
      body: { current: String(current || ''), next: String(next || '') },
    });
    setCsrf(payload.csrfToken);
    return payload;
  }

  function saveTarget(target) {
    return request('/admin/settings', { method: 'POST', body: { target } }).then(applySnapshot);
  }

  function clearSample() {
    return request('/admin/clear-sample', { method: 'POST' }).then(applySnapshot);
  }

  window.API = {
    load,
    me,
    login,
    logout,
    addEntry,
    updateEntry,
    deleteEntry,
    addMember,
    updateMember,
    memberPhoto,
    memberProfile,
    period,
    deleteMember,
    changePassword,
    saveTarget,
    clearSample,
    request,
    setCsrf,
  };
})();
