/* =========================================================
   app.js — منطق الموقع: تحميل البيانات من المخزن، العرض،
   والتعديل (للمدير) عن طريق commits على data/kpi.json.
   ========================================================= */

(function () {
  'use strict';

  const S = window.SITE_CONFIG;

  const state = {
    data: null,
    admin: null,
    view: 'dashboard',
    selectedMonth: null,
    selectedMember: null,
    selectedMonthly: null,
    kpiMode: 'cumulative',
    busy: false,
    error: null,
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------ helpers ------------------------------ */

  const dateFmtShort = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' });
  const dateFmtFull = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const monthFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' });
  const monthFmtShort = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long' });
  const num = new Intl.NumberFormat('en-US');

  const parseDate = (iso) => new Date(`${iso}T00:00:00`);
  const fmtDate = (iso) => (iso ? dateFmtShort.format(parseDate(iso)) : '—');
  const fmtDateFull = (iso) => (iso ? dateFmtFull.format(parseDate(iso)) : '—');
  const fmtMonth = (key) => (key ? monthFmt.format(parseDate(`${key}-01`)) : '—');
  const fmtMonthShort = (key) => (key ? monthFmtShort.format(parseDate(`${key}-01`)) : '—');

  function todayIso() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function uid(prefix) {
    let id;
    try {
      id = crypto.randomUUID();
    } catch (e) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return `${prefix}-${id}`;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const isNarrow = () => window.matchMedia('(max-width: 560px)').matches;
  function fmtDateCompact(iso) {
    if (!iso) return '—';
    if (!isNarrow()) return fmtDateFull(iso);
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }

  let toastTimer = null;
  function toast(message, kind) {
    const node = $('toast');
    node.textContent = message;
    node.className = `toast ${kind || ''}`;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.hidden = true;
    }, kind === 'error' ? 6000 : 3200);
  }

  /* ------------------------------- data -------------------------------- */

  async function loadData() {
    const parsed = await API.load();
    if (!parsed || !Array.isArray(parsed.members) || !Array.isArray(parsed.entries)) {
      throw new Error('السيرفر رجّع بيانات مش مفهومة.');
    }
    state.data = parsed;
    state.error = null;
  }

  /** تعديل نسخة من البيانات وحفظها على السيرفر. */
  async function commit(mutator, message) {
    if (!state.admin) throw new Error('مش مسجل دخول كمدير.');
    if (state.busy) throw new Error('فيه عملية حفظ شغالة، استنى ثانية.');

    state.busy = true;
    try {
      const data = JSON.parse(JSON.stringify(state.data));
      mutator(data);
      data.updatedAt = new Date().toISOString();
      data.version = data.version || 1;
      await API.save(data);
      state.data = data;
      renderAll();
      return data;
    } finally {
      state.busy = false;
    }
  }

  /* ------------------------------- model ------------------------------- */

  function buildModel() {
    const members = (state.data && state.data.members) || [];
    const entries = (state.data && state.data.entries) || [];

    const dates = Array.from(new Set(entries.map((e) => e.date))).sort();
    const totals = new Map();
    const counts = new Map();
    const lastDates = new Map();
    const perDate = new Map();

    members.forEach((m) => {
      totals.set(m.id, 0);
      counts.set(m.id, 0);
      lastDates.set(m.id, null);
    });

    entries.forEach((entry) => {
      if (!totals.has(entry.memberId)) {
        totals.set(entry.memberId, 0);
        counts.set(entry.memberId, 0);
        lastDates.set(entry.memberId, null);
      }
      totals.set(entry.memberId, totals.get(entry.memberId) + entry.points);
      counts.set(entry.memberId, counts.get(entry.memberId) + 1);
      const known = lastDates.get(entry.memberId);
      if (!known || entry.date > known) lastDates.set(entry.memberId, entry.date);
      const key = `${entry.memberId}:${entry.date}`;
      perDate.set(key, (perDate.get(key) || 0) + entry.points);
    });

    const series = members.map((member) => {
      let running = 0;
      const cumulative = [];
      const daily = [];
      dates.forEach((date) => {
        const points = perDate.get(`${member.id}:${date}`) || 0;
        running += points;
        cumulative.push(running);
        daily.push(points);
      });
      return { id: member.id, name: member.name, color: member.color, values: cumulative, daily };
    });

    const monthKeys = Array.from(new Set(entries.map((e) => e.date.slice(0, 7)))).sort();
    const months = monthKeys.map((key) => {
      const monthEntries = entries.filter((e) => e.date.slice(0, 7) === key);
      const perMember = new Map();
      let total = 0;
      monthEntries.forEach((entry) => {
        perMember.set(entry.memberId, (perMember.get(entry.memberId) || 0) + entry.points);
        total += entry.points;
      });
      const ranked = members
        .map((m) => ({ member: m, points: perMember.get(m.id) || 0 }))
        .sort((a, b) => b.points - a.points || a.member.name.localeCompare(b.member.name, 'ar'));
      return { key, total, entries: monthEntries.length, perMember, ranked };
    });

    const ranking = members
      .map((m) => ({
        member: m,
        total: totals.get(m.id) || 0,
        count: counts.get(m.id) || 0,
        lastDate: lastDates.get(m.id),
      }))
      .sort((a, b) => b.total - a.total || a.member.name.localeCompare(b.member.name, 'ar'));

    return { dates, totals, counts, lastDates, series, months, ranking };
  }

  /* ------------------------------- render ------------------------------ */

  function renderAll() {
    renderChrome();
    if (!state.data) {
      showView('dashboard');
      return;
    }
    const model = buildModel();
    renderDashboard(model);
    renderKpi(model);
    renderMonthly(model);
    renderAdmin(model);
    showView(state.view);
  }

  function renderChrome() {
    const isAdmin = !!state.admin;
    const badge = $('roleBadge');
    badge.textContent = isAdmin ? 'مدير' : 'زائر · قراءة فقط';
    badge.classList.toggle('admin', isAdmin);

    $('loginBtn').hidden = isAdmin || !ADMIN_ON;
    $('logoutBtn').hidden = !isAdmin;
    $('tabAdmin').hidden = !isAdmin || !ADMIN_ON;

    const data = state.data || { members: [], entries: [] };
    const hasSample =
      data.members.some((m) => m.sample) || data.entries.some((e) => e.sample);
    $('sampleBanner').hidden = !hasSample;
    $('bannerClearBtn').hidden = !isAdmin;

    $('errorBanner').hidden = !state.error;
    if (state.error) $('errorText').textContent = state.error;

    $('footerNote').textContent = state.data && state.data.updatedAt
      ? `آخر تحديث للبيانات: ${fmtDateFull(String(state.data.updatedAt).slice(0, 10))}`
      : '—';
  }

  function renderDashboard(model) {
    const active = state.data.members.filter((m) => m.active !== false);
    const totalPoints = state.data.entries.reduce((sum, e) => sum + e.points, 0);
    const lastDate = model.dates.length ? model.dates[model.dates.length - 1] : null;

    $('statMembers').textContent = num.format(active.length);
    $('statMembersNote').textContent =
      state.data.members.length > active.length
        ? `${state.data.members.length - active.length} عضو متوقف`
        : 'كل الأعضاء نشطين';

    $('statPoints').textContent = num.format(totalPoints);
    $('statPointsNote').textContent = `${num.format(state.data.entries.length)} حركة مسجّلة`;

    $('statAverage').textContent = num.format(
      active.length ? Math.round(totalPoints / active.length) : 0
    );

    $('statLastDate').textContent = lastDate ? fmtDate(lastDate) : '—';
    $('statLastNote').textContent = lastDate
      ? `آخر تسجيل نقاط في ${fmtDateFull(lastDate)}`
      : 'مفيش نقاط لسه';

    $('dashboardRange').textContent = model.dates.length
      ? `${fmtDate(model.dates[0])} ← ${fmtDate(model.dates[model.dates.length - 1])}`
      : 'مفيش بيانات';

    const list = $('rankingList');
    list.innerHTML = '';
    $('rankingEmpty').hidden = active.length > 0;
    $('rankingNote').textContent = model.ranking.length ? `الإجمالي ${num.format(totalPoints)} نقطة` : '';

    const maxTotal = model.ranking.length ? Math.max(1, model.ranking[0].total) : 1;

    model.ranking.forEach((row, index) => {
      const li = document.createElement('li');
      li.className = `rank-row${index === 0 ? ' first' : ''}`;
      const share = Math.max(2, Math.round((Math.max(0, row.total) / maxTotal) * 100));
      li.innerHTML = `
        <span class="rank-badge">${index + 1}</span>
        <span class="avatar" style="background:${row.member.color}">${escapeHtml(row.member.name.trim().slice(0, 1))}</span>
        <div class="rank-main">
          <div class="rank-name">
            ${escapeHtml(row.member.name)}
            ${row.member.active === false ? '<span class="pill">متوقف</span>' : ''}
          </div>
          <div class="rank-meta">
            ${num.format(row.count)} حركة${row.lastDate ? ` · آخر تسجيل ${fmtDate(row.lastDate)}` : ''}
          </div>
          <div class="bar"><span style="width:${share}%"></span></div>
        </div>
        <div class="rank-total">
          <strong>${num.format(row.total)}</strong>
          <span>نقطة</span>
        </div>`;
      list.appendChild(li);
    });
  }

  function renderKpi(model) {
    const chartHost = $('kpiChart');
    const visible = state.data.members.filter(
      (m) => m.active !== false || (model.counts.get(m.id) || 0) > 0
    );

    $('kpiRange').textContent = model.dates.length
      ? `${fmtDate(model.dates[0])} ← ${fmtDate(model.dates[model.dates.length - 1])}`
      : 'مفيش بيانات';

    $('kpiEmpty').hidden = model.dates.length > 0;

    document.querySelectorAll('#kpiMode button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === state.kpiMode);
    });
    $('kpiFoot').textContent =
      state.kpiMode === 'cumulative'
        ? 'المحور الأفقي من الأقدم (يمين) للأحدث (يسار). الرقم فوق كل نقطة = مجموع نقاط العضو لحد التاريخ ده.'
        : 'المحور الأفقي من الأقدم (يمين) للأحدث (يسار). الرقم فوق كل نقطة = النقاط اللي العضو خدها في اليوم ده.';

    const legend = $('kpiLegend');
    legend.innerHTML = '';
    visible.forEach((member) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `legend-chip${state.selectedMember === member.id ? ' active' : ''}`;
      btn.innerHTML = `<span class="legend-dot" style="background:${member.color}"></span>${escapeHtml(member.name)}`;
      btn.addEventListener('click', () => {
        state.selectedMember = state.selectedMember === member.id ? null : member.id;
        renderKpi(buildModel());
      });
      legend.appendChild(btn);
    });

    if (model.dates.length) {
      const series = model.series
        .filter((s) => visible.some((m) => m.id === s.id))
        .map((s) => ({
          id: s.id,
          name: s.name,
          color: s.color,
          values: state.kpiMode === 'cumulative' ? s.values : s.daily,
        }));
      window.KPICharts.combined(chartHost, {
        id: 'kpi',
        dates: model.dates,
        series,
        formatDate: fmtDateFull,
        formatShortDate: fmtDate,
        selectedId: state.selectedMember,
        onSelect: (id) => {
          state.selectedMember = id;
          renderKpi(buildModel());
        },
      });
    } else {
      chartHost.innerHTML = '';
    }

    const body = $('logBody');
    body.innerHTML = '';
    const rows = state.data.entries.slice().sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return String(b.id).localeCompare(String(a.id));
    });
    const memberById = new Map(state.data.members.map((m) => [m.id, m]));
    const canEdit = !!state.admin;
    $('logActionsHead').hidden = !canEdit;

    rows.forEach((entry) => {
      const member = memberById.get(entry.memberId);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="date">${escapeHtml(fmtDateCompact(entry.date))}</td>
        <td>
          <span class="member-cell">
            <span class="dot" style="background:${member ? member.color : '#888'}"></span>
            ${escapeHtml(member ? member.name : 'عضو محذوف')}
            ${entry.sample ? '<span class="sample-tag">تجريبي</span>' : ''}
          </span>
        </td>
        <td class="num ${entry.points < 0 ? 'neg' : 'pos'}" dir="ltr">${entry.points > 0 ? '+' : ''}${num.format(entry.points)}</td>
        <td class="muted note-cell">${escapeHtml(entry.note || '—')}</td>
        ${canEdit ? `<td><button type="button" class="btn ghost tiny" data-edit="${escapeHtml(entry.id)}">تعديل</button></td>` : ''}`;
      body.appendChild(tr);
    });

    $('logEmpty').hidden = rows.length > 0;
    $('logCount').textContent = rows.length ? `${num.format(rows.length)} حركة` : '';
    $('logTable').hidden = rows.length === 0;

    body.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entry = state.data.entries.find((e) => e.id === btn.dataset.edit);
        if (entry) openEntryDialog(entry);
      });
    });
  }

  function renderMonthly(model) {
    const chartHost = $('monthlyChart');
    const months = model.months;

    $('monthlyRange').textContent = months.length
      ? `${num.format(months.length)} ${months.length === 1 ? 'شهر' : 'شهور'} مسجّلة`
      : 'مفيش بيانات';
    $('monthlyEmpty').hidden = months.length > 0;

    const legend = $('monthlyLegend');
    legend.innerHTML = '';
    if (months.length) {
      // كل عضو بخطه الشهري على نفس المساحة (نفس فكرة صفحة المؤشرات)
      const monthlySeries = state.data.members
        .filter((m) => m.active !== false)
        .map((m) => ({
          id: m.id,
          name: m.name,
          color: m.color,
          values: months.map((month) => month.perMember.get(m.id) || 0),
        }));

      monthlySeries.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `legend-chip${state.selectedMonthly === item.id ? ' active' : ''}`;
        btn.innerHTML = `<span class="legend-dot" style="background:${item.color}"></span>${escapeHtml(item.name)}`;
        btn.addEventListener('click', () => {
          state.selectedMonthly = state.selectedMonthly === item.id ? null : item.id;
          renderMonthly(buildModel());
        });
        legend.appendChild(btn);
      });

      window.KPICharts.combined(chartHost, {
        id: 'monthly',
        dates: months.map((m) => m.key),
        series: monthlySeries,
        formatDate: (key) => fmtMonth(key),
        formatShortDate: (key) => fmtMonth(key),
        selectedId: state.selectedMonthly,
        onSelect: (id) => {
          state.selectedMonthly = id;
          renderMonthly(buildModel());
        },
      });
    } else {
      chartHost.innerHTML = '';
    }

    const chips = $('monthChips');
    chips.innerHTML = '';
    if (!months.length) {
      state.selectedMonth = null;
    } else if (!state.selectedMonth || !months.some((m) => m.key === state.selectedMonth)) {
      state.selectedMonth = months[months.length - 1].key;
    }
    months
      .slice()
      .reverse()
      .forEach((month) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `chip${month.key === state.selectedMonth ? ' active' : ''}`;
        btn.textContent = fmtMonth(month.key);
        btn.addEventListener('click', () => {
          state.selectedMonth = month.key;
          renderMonthly(buildModel());
        });
        chips.appendChild(btn);
      });

    const detail = $('monthDetail');
    detail.innerHTML = '';
    const selected = months.find((m) => m.key === state.selectedMonth);
    if (selected) {
      const activeMembers = state.data.members.filter((m) => m.active !== false);
      const top = selected.ranked.find((r) => r.points !== 0);
      const summary = document.createElement('div');
      summary.className = 'month-summary';
      summary.innerHTML = `
        <span>إجمالي الشهر: <b>${num.format(selected.total)}</b> نقطة</span>
        <span>عدد الحركات: <b>${num.format(selected.entries)}</b></span>
        <span>أفضل عضو: <b>${top ? escapeHtml(top.member.name) : '—'}</b></span>
        <span>متوسط العضو: <b>${num.format(activeMembers.length ? Math.round(selected.total / activeMembers.length) : 0)}</b></span>`;
      detail.appendChild(summary);

      const maxMonth = Math.max(1, ...selected.ranked.map((r) => r.points));
      selected.ranked.forEach((row, index) => {
        const share = selected.total > 0 ? Math.round((Math.max(0, row.points) / selected.total) * 100) : 0;
        const width = Math.max(2, Math.round((Math.max(0, row.points) / maxMonth) * 100));
        const node = document.createElement('div');
        node.className = 'month-row';
        node.innerHTML = `
          <span class="idx">${index + 1}</span>
          <div>
            <div class="name"><span class="dot" style="background:${row.member.color}"></span>${escapeHtml(row.member.name)}</div>
            <div class="share">${share}% من نقاط الشهر</div>
            <div class="bar"><span style="width:${width}%"></span></div>
          </div>
          <span class="pts">${num.format(row.points)}</span>`;
        detail.appendChild(node);
      });
    } else {
      detail.innerHTML = '<p class="empty">اختار شهر لعرض تقييمه.</p>';
    }

    const head = $('monthTableHead');
    const bodyEl = $('monthTableBody');
    head.innerHTML = '';
    bodyEl.innerHTML = '';
    $('monthTableEmpty').hidden = months.length > 0;
    $('monthTable').hidden = months.length === 0;
    if (!months.length) return;

    const headRow = document.createElement('tr');
    headRow.innerHTML =
      '<th>العضو</th>' +
      months.map((m) => `<th>${escapeHtml(fmtMonthShort(m.key))}</th>`).join('') +
      '<th>الإجمالي</th><th>الترتيب</th>';
    head.appendChild(headRow);

    model.ranking.forEach((row, index) => {
      const tr = document.createElement('tr');
      const cells = months
        .map((month) => `<td class="num">${num.format(month.perMember.get(row.member.id) || 0)}</td>`)
        .join('');
      tr.innerHTML = `
        <td><span class="member-cell"><span class="dot" style="background:${row.member.color}"></span>${escapeHtml(row.member.name)}</span></td>
        ${cells}
        <td class="num">${num.format(row.total)}</td>
        <td class="num">#${index + 1}</td>`;
      bodyEl.appendChild(tr);
    });
  }

  function renderAdmin(model) {
    if (!state.admin) return;

    $('adminRepoChip').textContent = S.isLocal
      ? 'سيرفر تجريبي محلي'
      : S.owner && S.repo
        ? `${S.owner}/${S.repo}`
        : 'إعدادات المخزن ناقصة';

    [['entryMember'], ['editMember']].forEach(([id]) => {
      const select = $(id);
      const previous = select.value;
      select.innerHTML = '';
      state.data.members.forEach((member) => {
        const option = document.createElement('option');
        option.value = member.id;
        option.textContent = member.name + (member.active === false ? ' (متوقف)' : '');
        select.appendChild(option);
      });
      if (previous && state.data.members.some((m) => m.id === previous)) select.value = previous;
    });

    if (!$('entryDate').value) $('entryDate').value = todayIso();

    const list = $('memberAdminList');
    list.innerHTML = '';
    state.data.members.forEach((member) => {
      const li = document.createElement('li');
      li.innerHTML = `
        <span class="dot" style="background:${member.color}"></span>
        <span class="name${member.active === false ? ' off' : ''}">${escapeHtml(member.name)}</span>
        <span class="muted small">${num.format(model.counts.get(member.id) || 0)} حركة · ${num.format(model.totals.get(member.id) || 0)} نقطة</span>
        <button type="button" class="btn ghost tiny" data-action="rename">تعديل</button>
        <button type="button" class="btn ghost tiny" data-action="toggle">${member.active === false ? 'تفعيل' : 'إيقاف'}</button>
        <button type="button" class="btn danger tiny" data-action="delete">حذف</button>`;

      li.querySelector('[data-action="rename"]').addEventListener('click', () => startMemberEdit(li, member));
      li.querySelector('[data-action="toggle"]').addEventListener('click', () => {
        run(() =>
          commit((data) => {
            const target = data.members.find((m) => m.id === member.id);
            if (target) target.active = target.active === false;
          }, `${member.active === false ? 'تفعيل' : 'إيقاف'} العضو ${member.name}`)
        , 'تم تحديث العضو');
      });
      li.querySelector('[data-action="delete"]').addEventListener('click', () => {
        if (!window.confirm(`حذف ${member.name} وكل نقاطه؟ الإجراء مش هينفع يترجع.`)) return;
        run(() =>
          commit((data) => {
            data.members = data.members.filter((m) => m.id !== member.id);
            data.entries = data.entries.filter((e) => e.memberId !== member.id);
          }, `حذف العضو ${member.name}`)
        , 'تم حذف العضو');
      });
      list.appendChild(li);
    });

    const body = $('adminLogBody');
    body.innerHTML = '';
    const rows = state.data.entries.slice().sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return String(b.id).localeCompare(String(a.id));
    });
    const memberById = new Map(state.data.members.map((m) => [m.id, m]));
    rows.forEach((entry) => {
      const member = memberById.get(entry.memberId);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="date">${escapeHtml(fmtDateCompact(entry.date))}</td>
        <td><span class="member-cell"><span class="dot" style="background:${member ? member.color : '#888'}"></span>${escapeHtml(member ? member.name : '—')}</span></td>
        <td class="num ${entry.points < 0 ? 'neg' : 'pos'}" dir="ltr">${num.format(entry.points)}</td>
        <td class="muted note-cell">${escapeHtml(entry.note || '—')}</td>
        <td><button type="button" class="btn ghost tiny" data-edit="${escapeHtml(entry.id)}">تعديل</button></td>`;
      body.appendChild(tr);
    });
    $('adminLogEmpty').hidden = rows.length > 0;
    $('adminLogTable').hidden = rows.length === 0;
    body.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entry = state.data.entries.find((e) => e.id === btn.dataset.edit);
        if (entry) openEntryDialog(entry);
      });
    });
  }

  function startMemberEdit(li, member) {
    li.innerHTML = `
      <input type="text" value="${escapeHtml(member.name)}" maxlength="60" data-field="name" />
      <input type="color" value="${member.color}" data-field="color" aria-label="لون العضو" />
      <button type="button" class="btn primary tiny" data-field="save">حفظ</button>
      <button type="button" class="btn ghost tiny" data-field="cancel">إلغاء</button>`;
    const nameInput = li.querySelector('[data-field="name"]');
    const colorInput = li.querySelector('[data-field="color"]');
    nameInput.focus();
    nameInput.select();

    const save = () => {
      const name = nameInput.value.trim();
      if (!name) {
        toast('اسم العضو مطلوب', 'error');
        return;
      }
      run(() =>
        commit((data) => {
          const target = data.members.find((m) => m.id === member.id);
          if (target) {
            target.name = name;
            target.color = colorInput.value;
          }
        }, `تعديل بيانات العضو ${name}`)
      , 'تم تعديل العضو');
    };

    li.querySelector('[data-field="save"]').addEventListener('click', save);
    li.querySelector('[data-field="cancel"]').addEventListener('click', () => renderAdmin(buildModel()));
    nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        save();
      }
    });
  }

  /** تنفيذ عملية حفظ مع رسائل واضحة. */
  async function run(action, successMessage) {
    try {
      await action();
      if (successMessage) toast(successMessage, 'ok');
    } catch (err) {
      toast(err.message || 'حصل خطأ أثناء الحفظ.', 'error');
      if (err.status === 401) {
        state.admin = null;
        API.logout().catch(() => {});
        renderChrome();
      }
    }
  }

  /* -------------------------------- views ------------------------------ */

  const VIEWS = ['dashboard', 'kpi', 'monthly', 'admin'];
  const ADMIN_ON = !(window.SITE_CONFIG && window.SITE_CONFIG.adminEnabled === false);

  function showView(name) {
    if (!VIEWS.includes(name)) name = 'dashboard';
    if (name === 'admin' && (!state.admin || !ADMIN_ON)) name = 'dashboard';
    state.view = name;

    const locked = !state.data;
    $('view-locked').hidden = !locked;
    if (locked) {
      $('lockedText').textContent = state.error || 'جرّب تحديث الصفحة.';
    }

    VIEWS.forEach((view) => {
      $(`view-${view}`).hidden = locked || view !== name;
    });
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.view === name);
    });
    $('bannerAdminBtn').hidden = !state.admin || name === 'admin';

    if (!locked) {
      const model = buildModel();
      if (name === 'kpi') renderKpi(model);
      if (name === 'monthly') renderMonthly(model);
    }
    if (window.location.hash.slice(1) !== name) {
      history.replaceState(null, '', `#${name}`);
    }
  }

  /* ------------------------------- dialogs ----------------------------- */

  function openLogin() {
    $('adminPassword').value = '';
    $('loginOverlay').hidden = false;
    setTimeout(() => $('adminPassword').focus(), 30);
  }

  function closeLogin() {
    $('loginOverlay').hidden = true;
    $('adminLoginForm').reset();
  }

  let editingEntryId = null;

  function openEntryDialog(entry) {
    editingEntryId = entry.id;
    $('editEntryId').value = entry.id;
    $('editMember').value = entry.memberId;
    $('editPoints').value = String(entry.points);
    $('editDate').value = entry.date;
    $('editNote').value = entry.note || '';
    $('entryOverlay').hidden = false;
  }

  function closeEntryDialog() {
    $('entryOverlay').hidden = true;
    editingEntryId = null;
  }

  /* -------------------------------- wire ------------------------------- */

  function wire() {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => showView(tab.dataset.view));
    });

    $('loginBtn').hidden = !ADMIN_ON;
    if (ADMIN_ON) $('loginBtn').addEventListener('click', openLogin);
    $('lockedRetryBtn').addEventListener('click', () => boot());
    $('errorRetryBtn').addEventListener('click', () => boot());
    $('refreshBtn').addEventListener('click', async () => {
      $('refreshBtn').disabled = true;
      try {
        await loadData();
        renderAll();
        toast('تم تحديث البيانات', 'ok');
      } catch (err) {
        state.error = err.message;
        renderChrome();
        toast(err.message, 'error');
      } finally {
        $('refreshBtn').disabled = false;
      }
    });

    const doLogout = () => {
      state.admin = null;
      API.logout().catch(() => {});
      renderAll();
      toast('تم تسجيل الخروج', 'ok');
    };
    $('logoutBtn').addEventListener('click', doLogout);
    $('adminLogoutBtn').addEventListener('click', doLogout);

    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!$('loginOverlay').hidden) closeLogin();
        if (!$('entryOverlay').hidden) closeEntryDialog();
      });
    });
    document.querySelectorAll('.overlay').forEach((overlay) => {
      overlay.addEventListener('mousedown', (event) => {
        if (event.target === overlay) {
          overlay.hidden = true;
          editingEntryId = null;
        }
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeLogin();
        closeEntryDialog();
      }
    });

    $('adminLoginForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = event.target.querySelector('button[type="submit"]');
      button.disabled = true;
      button.textContent = 'بيدخل...';
      try {
        await API.login($('adminPassword').value);
        state.admin = { at: Date.now() };
        closeLogin();
        renderAll();
        toast('أهلاً يا مدير', 'ok');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        button.disabled = false;
        button.textContent = 'دخول';
      }
    });

    $('addEntryForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const memberId = $('entryMember').value;
      const points = Number($('entryPoints').value);
      const date = $('entryDate').value;
      const note = $('entryNote').value.trim();

      if (!memberId) return toast('اختار عضو', 'error');
      if (!Number.isInteger(points) || points < -1000 || points > 1000) {
        return toast('النقاط لازم رقم صحيح بين -1000 و 1000', 'error');
      }
      if (!date) return toast('اختار التاريخ', 'error');

      const member = state.data.members.find((m) => m.id === memberId);
      await run(
        () =>
          commit((data) => {
            data.entries.push({
              id: uid('e'),
              memberId,
              points,
              date,
              note,
              sample: false,
              createdAt: new Date().toISOString(),
            });
          }, `إضافة ${points} نقطة لـ ${member ? member.name : 'عضو'}`),
        'تم حفظ النقاط'
      );
      $('entryNote').value = '';
    });

    $('addMemberForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = $('memberName').value.trim();
      if (!name) return toast('اسم العضو مطلوب', 'error');
      await run(
        () =>
          commit((data) => {
            data.members.push({
              id: uid('m'),
              name,
              color: $('memberColor').value,
              active: true,
              sample: false,
            });
          }, `إضافة عضو: ${name}`),
        'تمت إضافة العضو'
      );
      $('memberName').value = '';
    });

    $('editEntryForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!editingEntryId) return;
      const points = Number($('editPoints').value);
      if (!Number.isInteger(points) || points < -1000 || points > 1000) {
        return toast('النقاط لازم رقم صحيح بين -1000 و 1000', 'error');
      }
      const id = editingEntryId;
      const payload = {
        memberId: $('editMember').value,
        points,
        date: $('editDate').value,
        note: $('editNote').value.trim(),
      };
      closeEntryDialog();
      await run(
        () =>
          commit((data) => {
            const target = data.entries.find((e) => e.id === id);
            if (target) Object.assign(target, payload);
          }, 'تعديل حركة نقاط'),
        'تم تعديل الحركة'
      );
    });

    $('deleteEntryBtn').addEventListener('click', async () => {
      if (!editingEntryId) return;
      if (!window.confirm('حذف الحركة دي؟')) return;
      const id = editingEntryId;
      closeEntryDialog();
      await run(
        () =>
          commit((data) => {
            data.entries = data.entries.filter((e) => e.id !== id);
          }, 'حذف حركة نقاط'),
        'تم حذف الحركة'
      );
    });

    $('passwordForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const current = $('currentPassword').value;
      const next = $('newPassword').value;
      if (next !== $('confirmPassword').value) {
        return toast('تأكيد كلمة السر مش مطابق', 'error');
      }
      if (next.length < 8) return toast('كلمة السر الجديدة لازم 8 حروف على الأقل', 'error');
      if (!state.admin) return toast('مش مسجل دخول كمدير', 'error');

      const button = event.target.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        await API.changePassword(current, next);
        state.admin = { at: Date.now() };
        event.target.reset();
        toast('تم تغيير كلمة السر', 'ok');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });

    $('clearSampleBtn').addEventListener('click', async () => {
      if (!window.confirm('مسح الأعضاء والنقاط التجريبية؟ البيانات الحقيقية مش هتتأثر.')) return;
      await run(
        () =>
          commit((data) => {
            data.entries = data.entries.filter((e) => !e.sample);
            data.members = data.members.filter((m) => {
              if (!m.sample) return true;
              const hasReal = data.entries.some((e) => e.memberId === m.id);
              if (hasReal) {
                m.sample = false;
                return true;
              }
              return false;
            });
          }, 'مسح البيانات التجريبية'),
        'تم مسح البيانات التجريبية'
      );
    });
    $('bannerClearBtn').addEventListener('click', () => $('clearSampleBtn').click());
    $('bannerAdminBtn').addEventListener('click', () => showView('admin'));

    $('exportBtn').addEventListener('click', () => {
      const memberById = new Map(state.data.members.map((m) => [m.id, m]));
      const escape = (value) => `"${String(value === undefined || value === null ? '' : value).replace(/"/g, '""')}"`;
      const rows = state.data.entries
        .slice()
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        .map((entry) => {
          const member = memberById.get(entry.memberId);
          return [member ? member.name : '', entry.date, entry.points, entry.note || ''].map(escape).join(',');
        });
      const csv = ['العضو,التاريخ,النقاط,ملاحظة'].concat(rows).join('\r\n');
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'soony-kpi.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!state.data) return;
        const model = buildModel();
        if (state.view === 'kpi') renderKpi(model);
        if (state.view === 'monthly') renderMonthly(model);
      }, 180);
    });

    window.addEventListener('hashchange', () => {
      const target = window.location.hash.slice(1);
      if (target && target !== state.view) showView(target);
    });
  }

  /* -------------------------------- boot ------------------------------- */

  async function boot() {
    $('errorBanner').hidden = true;
    try {
      await loadData();
      if (!state.admin) {
        const viewer = await API.me();
        if (viewer && viewer.canEdit) state.admin = { at: Date.now() };
      }
      renderAll();
    } catch (err) {
      state.data = null;
      state.error = err.message || 'حصل خطأ في تحميل البيانات.';
      renderChrome();
      showView('dashboard');
    }
  }

  wire();
  showView((window.location.hash || '#dashboard').slice(1));
  boot();
})();
