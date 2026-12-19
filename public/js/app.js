/* =========================================================
   app.js — الموقع كله: أربع شاشات + الإدارة.
   البيانات من السيرفر، والصلاحيات بتتحقق على السيرفر.
   ========================================================= */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const PALETTE = ['#FF8A1F', '#F7B928', '#F5A623', '#FFB067', '#FFD08A', '#C46A12', '#E97612'];
  const nf = new Intl.NumberFormat('en-US');

  const state = {
    data: null,
    admin: false,
    view: 'team',
    month: 'all',
    mode: 'cumulative',
    highlight: null,
    freshId: null,
  };

  /* ------------------------------ أدوات صغيرة ------------------------------ */

  function parseDate(iso) {
    const parts = String(iso).split('-').map(Number);
    return { y: parts[0], m: parts[1], d: parts[2] };
  }
  function dayLabel(iso) {
    const p = parseDate(iso);
    return `${p.d} ${MONTHS[p.m - 1]}`;
  }
  function dayLabelYear(iso) {
    const p = parseDate(iso);
    return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
  }
  function monthKey(iso) {
    return String(iso).slice(0, 7);
  }
  function monthLabel(key) {
    const parts = key.split('-').map(Number);
    return `${MONTHS[parts[1] - 1]} ${parts[0]}`;
  }
  function todayISO() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function dayBefore(iso) {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  function signed(n) {
    return (n > 0 ? '+' : '') + nf.format(n);
  }
  function ptsClass(n) {
    return n > 0 ? 'plus' : n < 0 ? 'minus' : '';
  }
  function memberById(id) {
    return (state.data.members || []).find((m) => m.id === id) || null;
  }
  function activeMembers() {
    return (state.data.members || []).filter((m) => m.active !== false);
  }
  function reasonOf(id) {
    return (state.data.reasons || []).find((r) => r.id === id) || null;
  }
  function reasonLabel(id) {
    const r = reasonOf(id);
    return r ? r.label : 'مخصص';
  }

  /* ألوان الأعضاء: لون العضو لو مختلف، وإلا لون من ألوان سوني بالترتيب. */
  let colorMap = new Map();
  function buildColors() {
    colorMap = new Map();
    const used = new Set();
    let index = 0;
    activeMembers().forEach((m) => {
      let color = String(m.color || '').toLowerCase();
      if (!color || used.has(color)) {
        let guard = 0;
        do {
          color = PALETTE[index % PALETTE.length].toLowerCase();
          index += 1;
          guard += 1;
        } while (used.has(color) && guard < 40);
      }
      used.add(color);
      colorMap.set(m.id, color);
    });
  }
  function colorOf(id) {
    return colorMap.get(id) || PALETTE[0];
  }

  function totalsOf(entries) {
    const map = new Map();
    entries.forEach((e) => map.set(e.memberId, (map.get(e.memberId) || 0) + e.points));
    return map;
  }

  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const clockFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });

  /** عدّاد بيطلع من صفر للرقم — بيتقفل لو المستخدم طالب تقليل الحركة. */
  function countUp(el, value, delay) {
    if (reduceMotion || !el) {
      el.textContent = signed(value);
      return;
    }
    const start = performance.now() + (delay || 0);
    const duration = 620;
    const from = 0;
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    function frame(now) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      el.textContent = signed(Math.round(from + (value - from) * ease(t)));
      if (t < 1) requestAnimationFrame(frame);
      else el.textContent = signed(value);
    }
    el.textContent = signed(from);
    requestAnimationFrame(frame);
  }

  function toast(message) {
    const t = $('toast');
    t.textContent = message;
    t.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      t.hidden = true;
    }, 2600);
  }

  function openSheet(id) {
    $(id).hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeSheet(id) {
    $(id).hidden = true;
    document.body.style.overflow = '';
  }

  /* ------------------------------ الترتيب ------------------------------ */

  function renderRank(listEl, rows, onTap, options) {
    listEl.textContent = '';
    const showLast = !!(options && options.showLast);
    const rankOffset = (options && options.rankOffset) || 0;
    const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.points)));
    rows.forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'rise' + (i === 0 && rankOffset === 0 ? ' top' : '');
      li.style.setProperty('--i', String(Math.min(i, 10)));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'row-btn';

      const no = document.createElement('span');
      no.className = 'no';
      no.textContent = String(i + 1 + rankOffset);

      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = row.name;

      if (showLast) {
        const sub = document.createElement('span');
        sub.className = 'sub';
        sub.textContent = row.last ? `آخر حركة ${dayLabel(row.last)}` : 'لسه مفيش نقاط';
        nm.appendChild(sub);
      }

      const pts = document.createElement('span');
      pts.className = 'pts ' + ptsClass(row.points);
      pts.textContent = signed(row.points);
      countUp(pts, row.points, 120 + i * 55);

      btn.append(no, nm, pts);
      if (onTap) btn.addEventListener('click', () => onTap(row));

      const bar = document.createElement('div');
      bar.className = 'share';
      const fill = document.createElement('i');
      const pct = Math.round((Math.abs(row.points) / maxAbs) * 100);
      fill.style.width = row.points === 0 ? '0%' : Math.max(3, pct) + '%';
      fill.style.background = row.color;
      fill.style.setProperty('--i', String(Math.min(i, 10)));
      bar.appendChild(fill);

      li.append(btn, bar);
      listEl.appendChild(li);
    });
  }

  function rankRows(entries) {
    const map = totalsOf(entries);
    const last = new Map();
    entries.forEach((e) => {
      const current = last.get(e.memberId);
      if (!current || e.date > current) last.set(e.memberId, e.date);
    });
    return activeMembers()
      .map((m) => ({
        id: m.id,
        name: m.name,
        points: map.get(m.id) || 0,
        color: colorOf(m.id),
        last: last.get(m.id) || null,
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ar'));
  }

  function renderHero(rows) {
    const hero = $('heroCard');
    if (!rows.length) {
      hero.hidden = true;
      return;
    }
    const top = rows[0];
    hero.hidden = false;
    hero.textContent = '';

    const disc = document.createElement('div');
    disc.className = 'disc';
    disc.style.background = `linear-gradient(135deg, ${top.color}, #F7B928)`;
    disc.textContent = top.name.trim().charAt(0);

    const meta = document.createElement('div');
    meta.className = 'h-meta';
    const name = document.createElement('div');
    name.className = 'h-name';
    name.textContent = top.name;
    const sub = document.createElement('div');
    sub.className = 'h-sub';
    sub.textContent = top.last ? `الأول في الفريق · آخر حركة ${dayLabel(top.last)}` : 'الأول في الفريق';
    meta.append(name, sub);

    const badge = document.createElement('div');
    badge.className = 'h-badge';
    badge.textContent = signed(top.points);
    countUp(badge, top.points, 180);

    hero.append(disc, meta, badge);
    hero.onclick = () => openMember(top.id);
  }

  function renderTeam() {
    if (!state.data) return;
    const members = activeMembers();
    const rows = rankRows(state.data.entries);
    renderHero(rows);
    renderRank($('rankList'), rows.slice(1), (row) => openMember(row.id), { showLast: true, rankOffset: 1 });
    $('rankList').hidden = rows.length === 0;
    $('teamEmpty').hidden = rows.length > 0;

    const last = state.data.entries.reduce((acc, e) => (!acc || e.date > acc ? e.date : acc), null);
    const total = rows.reduce((sum, r) => sum + r.points, 0);
    let stamp = '';
    try {
      stamp = clockFmt.format(new Date(state.data.updatedAt || Date.now()));
    } catch (err) {
      stamp = '';
    }
    $('teamLead').textContent = members.length
      ? `${nf.format(members.length)} أعضاء · ${signed(total)} نقطة${stamp ? ` · اتحدّث ${stamp}` : ''}`
      : 'لسه مفيش أعضاء.';
  }

  /* ------------------------------ المؤشرات ------------------------------ */

  function monthKeys() {
    const set = new Set(state.data.entries.map((e) => monthKey(e.date)));
    return Array.from(set).sort().reverse();
  }

  function renderKpi() {
    if (!state.data) return;
    const keys = monthKeys();
    if (state.month !== 'all' && keys.indexOf(state.month) === -1) state.month = 'all';

    const chips = $('monthChips');
    chips.textContent = '';
    const addChip = (key, text) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (state.month === key ? ' on' : '');
      b.textContent = text;
      b.addEventListener('click', () => {
        state.month = key;
        state.highlight = null;
        renderKpi();
      });
      chips.appendChild(b);
    };
    addChip('all', 'كل الشهور');
    keys.forEach((k) => addChip(k, monthLabel(k)));

    $('modeSeg')
      .querySelectorAll('button')
      .forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));

    const members = activeMembers();
    const memberIds = new Set(members.map((m) => m.id));
    const scoped = state.data.entries.filter(
      (e) => memberIds.has(e.memberId) && (state.month === 'all' || monthKey(e.date) === state.month)
    );

    const hasData = scoped.length > 0;
    $('chartHost').hidden = !hasData;
    $('kpiEmpty').hidden = hasData;
    $('legend').hidden = !hasData;

    if (hasData) {
      const realDates = Array.from(new Set(scoped.map((e) => e.date))).sort();
      let dates;
      let series;

      if (state.mode === 'daily') {
        const focus = state.highlight ? members.find((m) => m.id === state.highlight) : null;
        dates = realDates;
        series = [
          {
            id: focus ? focus.id : 'team',
            name: focus ? focus.name : 'الفريق',
            color: focus ? colorOf(focus.id) : '#FF8A1F',
            values: realDates.map((d) =>
              scoped
                .filter((e) => e.date === d && (!focus || e.memberId === focus.id))
                .reduce((s, e) => s + e.points, 0)
            ),
          },
        ];
      } else {
        dates = [dayBefore(realDates[0])].concat(realDates);
        series = members.map((m) => {
          let running = 0;
          const values = dates.map((d) => {
            running += scoped
              .filter((e) => e.memberId === m.id && e.date === d)
              .reduce((s, e) => s + e.points, 0);
            return running;
          });
          return { id: m.id, name: m.name, color: colorOf(m.id), values };
        });
      }

      window.Charts.render($('chartHost'), {
        dates,
        series,
        mode: state.mode,
        highlight: state.highlight,
        formatDate: (iso) => {
          const p = parseDate(iso);
          return `${p.d}/${p.m}`;
        },
      });

      $('chartHint').textContent =
        state.mode === 'daily'
          ? 'مجموع نقاط الفريق في كل يوم — دوس على اسم عضو تشوف نقاطه لوحده.'
          : 'دوس على اسم عضو تبرز خطه، ودوس تاني تلغي.';

      const legend = $('legend');
      legend.textContent = '';
      const scopeTotals = totalsOf(scoped);
      members.forEach((m) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = state.highlight === m.id ? 'on' : '';

        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.style.background = colorOf(m.id);

        const nm = document.createElement('span');
        nm.textContent = m.name;

        const val = document.createElement('span');
        val.className = 'val';
        val.textContent = signed(scopeTotals.get(m.id) || 0);

        b.append(dot, nm, val);
        b.addEventListener('click', () => {
          state.highlight = state.highlight === m.id ? null : m.id;
          renderKpi();
        });
        legend.appendChild(b);
      });
    }

    const rows = rankRows(scoped);
    renderRank($('monthList'), rows, (row) => openMember(row.id));
    $('monthList').hidden = rows.length === 0;
    $('monthEmpty').hidden = rows.length > 0;
    $('monthTitle').textContent = state.month === 'all' ? 'إجمالي كل الشهور' : `نقاط ${monthLabel(state.month)}`;
  }

  /* ------------------------------ النشاط ------------------------------ */

  function renderActivity() {
    if (!state.data) return;
    const feed = $('feed');
    feed.textContent = '';

    const entries = state.data.entries.slice().sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    entries.forEach((e, index) => {
      const m = memberById(e.memberId);
      if (!m) return;

      const li = document.createElement('li');
      li.className = 'item rise' + (state.freshId === e.id ? ' fresh' : '');
      li.style.setProperty('--i', String(Math.min(index, 9)));

      const top = document.createElement('div');
      top.className = 'item-top';
      const nm = document.createElement('span');
      nm.className = 'item-name';
      nm.textContent = m.name;
      const pts = document.createElement('span');
      pts.className = 'item-pts ' + ptsClass(e.points);
      pts.textContent = signed(e.points);
      top.append(nm, pts);

      const reason = document.createElement('div');
      reason.className = 'item-reason';
      reason.textContent = reasonLabel(e.reasonId);

      const meta = document.createElement('div');
      meta.className = 'item-meta';
      const date = document.createElement('span');
      date.textContent = dayLabelYear(e.date);
      meta.appendChild(date);

      if (e.note) {
        const sep = document.createElement('span');
        sep.className = 'sep';
        sep.textContent = '·';
        const note = document.createElement('span');
        note.className = 'note';
        note.textContent = e.note;
        meta.append(sep, note);
      }

      if (state.admin) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'item-edit';
        edit.textContent = 'تعديل';
        edit.addEventListener('click', () => openEdit(e.id));
        meta.appendChild(edit);
      }

      li.append(top, reason, meta);
      feed.appendChild(li);
    });

    $('feedEmpty').hidden = entries.length > 0;
  }

  /* ------------------------------ قائمة النقاط ------------------------------ */

  function renderPoints() {
    if (!state.data) return;
    const list = $('pointsList');
    list.textContent = '';
    (state.data.reasons || []).forEach((r, index) => {
      const li = document.createElement('li');
      li.className = 'rise';
      li.style.setProperty('--i', String(Math.min(index, 12)));
      const name = document.createElement('span');
      name.textContent = r.label;
      const val = document.createElement('span');
      val.className = 'pt-val';
      if (r.custom || r.points === null || r.points === undefined) {
        val.textContent = 'المدير يحددها';
        val.style.color = 'var(--muted)';
        val.style.fontWeight = '600';
        val.style.fontSize = '12.5px';
      } else {
        val.classList.add(ptsClass(r.points));
        val.textContent = signed(r.points);
      }
      li.append(name, val);
      list.appendChild(li);
    });
  }

  /* ------------------------------ الإدارة ------------------------------ */

  function fillMemberSelect(select, selectedId) {
    select.textContent = '';
    (state.data.members || []).forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name + (m.active === false ? ' (متوقف)' : '');
      if (m.id === selectedId) opt.selected = true;
      select.appendChild(opt);
    });
  }

  function fillReasonSelect(select, selectedId) {
    select.textContent = '';
    (state.data.reasons || []).forEach((r) => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = r.custom ? 'مخصص' : `${r.label} · ${signed(r.points)}`;
      if (r.id === selectedId) opt.selected = true;
      select.appendChild(opt);
    });
  }

  function syncAddForm() {
    const r = reasonOf($('fReason').value);
    const custom = !r || r.custom;
    $('fPointsWrap').hidden = !custom;
    $('fNoteLabel').textContent = custom ? 'السبب (مطلوب)' : 'ملاحظة (اختياري)';
    const value = $('fValue');
    if (custom) {
      const raw = $('fPoints').value;
      const num = Number(raw) || 0;
      value.textContent = raw === '' ? '—' : signed(num);
      value.className = 'val-chip' + (raw === '' ? '' : ' ' + ptsClass(num));
    } else {
      value.textContent = signed(r.points);
      value.className = 'val-chip ' + ptsClass(r.points);
    }
  }

  function syncEditForm() {
    const r = reasonOf($('editReason').value);
    const custom = !r || r.custom;
    $('editPointsWrap').hidden = !custom;
    $('editNoteLabel').textContent = custom ? 'السبب (مطلوب)' : 'ملاحظة (اختياري)';
  }

  function renderAdmin() {
    if (!state.data) return;
    const currentMember = $('fMember').value;
    const currentReason = $('fReason').value;
    fillMemberSelect($('fMember'), currentMember || undefined);
    fillReasonSelect($('fReason'), currentReason || undefined);
    if (!currentReason) {
      const first = (state.data.reasons || [])[0];
      if (first) $('fReason').value = first.id;
    }
    syncAddForm();

    const list = $('memberList');
    list.textContent = '';
    (state.data.members || []).forEach((m) => {
      const li = document.createElement('li');
      const input = document.createElement('input');
      input.type = 'text';
      input.value = m.name;
      input.maxLength = 60;
      input.setAttribute('aria-label', 'اسم العضو');
      input.addEventListener('change', async () => {
        const name = input.value.trim();
        if (!name || name === m.name) return;
        try {
          state.data = await window.API.updateMember(m.id, { name });
          afterData();
          toast('اتحفظ الاسم');
        } catch (err) {
          input.value = m.name;
          toast(err.message);
        }
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn';
      del.setAttribute('aria-label', `حذف ${m.name}`);
      del.textContent = '×';
      del.addEventListener('click', async () => {
        if (!window.confirm(`حذف ${m.name}؟ كل نقاطه هتتشال معاه.`)) return;
        try {
          state.data = await window.API.deleteMember(m.id);
          afterData();
          toast('اتحذف');
        } catch (err) {
          toast(err.message);
        }
      });

      li.append(input, del);
      list.appendChild(li);
    });
    $('membersCount').textContent = `(${nf.format((state.data.members || []).length)})`;

    const hasSample =
      (state.data.members || []).some((m) => m.sample) || (state.data.entries || []).some((e) => e.sample);
    $('clearSampleBtn').hidden = !hasSample;
  }

  /* ------------------------------ الشيتات ------------------------------ */

  function openMember(id) {
    const m = memberById(id);
    if (!m) return;
    $('memberSheetTitle').textContent = m.name;

    const body = $('memberSheetBody');
    body.textContent = '';

    const entries = state.data.entries
      .filter((e) => e.memberId === id)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const total = entries.reduce((sum, e) => sum + e.points, 0);

    const head = document.createElement('div');
    head.className = 'member-total';
    const num = document.createElement('strong');
    num.className = 'mt-num ' + ptsClass(total);
    num.textContent = signed(total);
    countUp(num, total, 60);
    const caption = document.createElement('span');
    caption.className = 'mt-cap';
    caption.textContent = entries.length ? `${nf.format(entries.length)} حركة مسجّلة` : 'مفيش حركات لسه';
    head.append(num, caption);
    body.appendChild(head);

    if (entries.length) {
      const ul = document.createElement('ul');
      ul.className = 'mini';
      entries.slice(0, 15).forEach((e) => {
        const li = document.createElement('li');
        const left = document.createElement('div');
        const reason = document.createElement('div');
        reason.className = 'm-reason';
        reason.textContent = reasonLabel(e.reasonId);
        const date = document.createElement('div');
        date.className = 'm-date';
        date.textContent = dayLabelYear(e.date) + (e.note ? ` · ${e.note}` : '');
        left.append(reason, date);
        const pts = document.createElement('span');
        pts.className = 'm-pts ' + ptsClass(e.points);
        pts.textContent = signed(e.points);
        li.append(left, pts);
        ul.appendChild(li);
      });
      body.appendChild(ul);
    }

    openSheet('memberSheet');
  }

  function openEdit(id) {
    const e = state.data.entries.find((x) => x.id === id);
    if (!e) return;
    $('editId').value = id;
    fillMemberSelect($('editMember'), e.memberId);
    fillReasonSelect($('editReason'), e.reasonId);
    $('editPoints').value = String(e.points);
    $('editDate').value = e.date;
    $('editNote').value = e.note || '';
    $('editErr').hidden = true;
    syncEditForm();
    openSheet('editSheet');
  }

  /* ------------------------------ العمليات ------------------------------ */

  async function afterMutation(snapshot) {
    state.data = snapshot;
    afterData();
  }

  function handleAuthError(err) {
    if (err && (err.status === 401 || err.status === 403)) {
      state.admin = false;
      $('loginBtn').hidden = false;
      $('adminChip').hidden = true;
      openSheet('loginSheet');
      setView('team');
      return true;
    }
    return false;
  }

  async function submitAdd(ev) {
    ev.preventDefault();
    const errBox = $('addErr');
    errBox.hidden = true;

    const memberId = $('fMember').value;
    const reasonId = $('fReason').value;
    const reason = reasonOf(reasonId);
    const custom = !reason || reason.custom;
    const date = $('fDate').value || todayISO();
    const note = $('fNote').value.trim();
    const points = custom ? Number($('fPoints').value) : null;

    const fail = (msg) => {
      errBox.textContent = msg;
      errBox.hidden = false;
    };

    if (!memberId) return fail('اختار العضو.');
    if (!reason) return fail('اختار البند.');
    if (custom) {
      if (!Number.isInteger(points)) return fail('اكتب عدد النقاط (رقم صحيح).');
      if (!note) return fail('بند «مخصص» لازم يتكتب فيه السبب.');
    }

    const btn = $('saveBtn');
    btn.disabled = true;
    const before = new Set(state.data.entries.map((e) => e.id));
    try {
      const snapshot = await window.API.addEntry({
        memberId,
        reasonId,
        points: custom ? points : undefined,
        date,
        note,
      });
      const added = snapshot.entries.find((e) => !before.has(e.id));
      state.freshId = added ? added.id : null;
      await afterMutation(snapshot);
      if (state.freshId) {
        const freshId = state.freshId;
        setTimeout(() => {
          if (state.freshId === freshId) state.freshId = null;
        }, 1600);
      }
      const m = memberById(memberId);
      toast(`اتسجلت ${signed(custom ? points : reason.points)} لـ ${m ? m.name : ''}`);
      $('fNote').value = '';
      $('fPoints').value = '';
      syncAddForm();
    } catch (err) {
      if (!handleAuthError(err)) fail(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function submitEdit(ev) {
    ev.preventDefault();
    const errBox = $('editErr');
    errBox.hidden = true;
    const id = $('editId').value;
    const reasonId = $('editReason').value;
    const reason = reasonOf(reasonId);
    const custom = !reason || reason.custom;
    const note = $('editNote').value.trim();
    const points = custom ? Number($('editPoints').value) : null;
    const date = $('editDate').value;

    const fail = (msg) => {
      errBox.textContent = msg;
      errBox.hidden = false;
    };
    if (!date) return fail('اختار التاريخ.');
    if (custom) {
      if (!Number.isInteger(points)) return fail('اكتب عدد النقاط (رقم صحيح).');
      if (!note) return fail('بند «مخصص» لازم يتكتب فيه السبب.');
    }

    try {
      const snapshot = await window.API.updateEntry(id, {
        memberId: $('editMember').value,
        reasonId,
        points: custom ? points : undefined,
        date,
        note,
      });
      await afterMutation(snapshot);
      closeSheet('editSheet');
      toast('اتحفظ التعديل');
    } catch (err) {
      if (!handleAuthError(err)) fail(err.message);
    }
  }

  async function deleteEntry() {
    const id = $('editId').value;
    if (!id) return;
    if (!window.confirm('حذف الحركة دي؟')) return;
    try {
      const snapshot = await window.API.deleteEntry(id);
      await afterMutation(snapshot);
      closeSheet('editSheet');
      toast('اتحذفت');
    } catch (err) {
      if (!handleAuthError(err)) {
        $('editErr').textContent = err.message;
        $('editErr').hidden = false;
      }
    }
  }

  async function addMember(ev) {
    ev.preventDefault();
    const input = $('newMemberName');
    const name = input.value.trim();
    if (!name) return;
    try {
      const snapshot = await window.API.addMember({ name });
      await afterMutation(snapshot);
      input.value = '';
      toast('اتضاف العضو');
    } catch (err) {
      if (!handleAuthError(err)) toast(err.message);
    }
  }

  async function changePassword(ev) {
    ev.preventDefault();
    const errBox = $('pwErr');
    errBox.hidden = true;
    const current = $('pwCurrent').value;
    const next = $('pwNew').value;
    if (next.length < 8) {
      errBox.textContent = 'كلمة السر الجديدة لازم 8 حروف على الأقل.';
      errBox.hidden = false;
      return;
    }
    try {
      await window.API.changePassword(current, next);
      $('pwCurrent').value = '';
      $('pwNew').value = '';
      toast('اتغيرت كلمة السر');
    } catch (err) {
      if (!handleAuthError(err)) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    }
  }

  async function doLogin(ev) {
    ev.preventDefault();
    const errBox = $('loginErr');
    errBox.hidden = true;
    const password = $('loginPw').value;
    if (!password) {
      errBox.textContent = 'اكتب كلمة السر.';
      errBox.hidden = false;
      return;
    }
    try {
      await window.API.login(password);
      const me = await window.API.me();
      state.admin = !!(me && me.canEdit);
      $('loginPw').value = '';
      $('loginBtn').hidden = true;
      $('adminChip').hidden = false;
      closeSheet('loginSheet');
      toast('أهلاً بيك');
      renderActivity();
      setView('admin');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  }

  async function logout() {
    try {
      await window.API.logout();
    } catch (err) {
      /* حتى لو فشل الطلب، بنقفل الواجهة */
    }
    state.admin = false;
    $('loginBtn').hidden = false;
    $('adminChip').hidden = true;
    renderActivity();
    setView('team');
    toast('خرجت');
  }

  function downloadCsv() {
    const header = ['التاريخ', 'العضو', 'البند', 'النقاط', 'الملاحظة'];
    const rows = state.data.entries
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((e) => {
        const m = memberById(e.memberId);
        return [e.date, m ? m.name : '', reasonLabel(e.reasonId), String(e.points), (e.note || '').replace(/"/g, '""')];
      });
    const csv = [header].concat(rows)
      .map((cells) => cells.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'soony-kpi.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ------------------------------ التنقل ------------------------------ */

  function setView(name) {
    if (name === 'admin' && !state.admin) {
      openSheet('loginSheet');
      return;
    }
    state.view = name;
    document.querySelectorAll('.view').forEach((v) => {
      v.hidden = v.id !== 'view-' + name;
    });
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('on', t.dataset.view === name);
    });
    if (name === 'admin') renderAdmin();
    if (name === 'kpi') renderKpi();
    window.scrollTo(0, 0);
  }

  function afterData() {
    buildColors();
    $('errBanner').hidden = true;
    renderTeam();
    renderKpi();
    renderActivity();
    renderPoints();
    renderAdmin();
  }

  /* ------------------------------ التشغيل ------------------------------ */

  async function boot() {
    try {
      const data = await window.API.load();
      state.data = data;
      let me = null;
      try {
        me = await window.API.me();
      } catch (err) {
        me = null;
      }
      state.admin = !!(me && me.canEdit);
      if (state.admin) {
        $('loginBtn').hidden = true;
        $('adminChip').hidden = false;
      }
      $('fDate').value = todayISO();
      afterData();
    } catch (err) {
      $('errBanner').hidden = false;
      $('errText').textContent = err.message || 'مش قادر أحمّل البيانات.';
      $('teamLead').textContent = 'مش قادر أحمّل البيانات.';
    }
  }

  function wire() {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => setView(tab.dataset.view));
    });
    $('adminChip').addEventListener('click', () => setView('admin'));
    $('loginBtn').addEventListener('click', () => {
      $('loginErr').hidden = true;
      openSheet('loginSheet');
      setTimeout(() => $('loginPw').focus(), 50);
    });
    $('retryBtn').addEventListener('click', boot);
    $('toPoints').addEventListener('click', () => setView('points'));

    $('modeSeg')
      .querySelectorAll('button')
      .forEach((b) =>
        b.addEventListener('click', () => {
          state.mode = b.dataset.mode;
          renderKpi();
        })
      );

    $('addForm').addEventListener('submit', submitAdd);
    $('fReason').addEventListener('change', syncAddForm);
    $('fPoints').addEventListener('input', syncAddForm);
    $('editForm').addEventListener('submit', submitEdit);
    $('editReason').addEventListener('change', syncEditForm);
    $('deleteBtn').addEventListener('click', deleteEntry);
    $('addMemberForm').addEventListener('submit', addMember);
    $('pwForm').addEventListener('submit', changePassword);
    $('loginForm').addEventListener('submit', doLogin);
    $('logoutBtn').addEventListener('click', logout);
    $('csvBtn').addEventListener('click', downloadCsv);
    $('clearSampleBtn').addEventListener('click', async () => {
      if (!window.confirm('مسح البيانات التجريبية بس؟')) return;
      try {
        await afterMutation(await window.API.clearSample());
        toast('اتمسحت');
      } catch (err) {
        if (!handleAuthError(err)) toast(err.message);
      }
    });

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const wrap = el.closest('.sheet-wrap');
        if (wrap) closeSheet(wrap.id);
      });
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.view === 'kpi' && state.data) renderKpi();
      }, 180);
    });
  }

  wire();
  boot();
})();
