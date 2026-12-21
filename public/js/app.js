/* =========================================================
   app.js — الموقع كله: أربع شاشات + الإدارة.
   البيانات من السيرفر، والصلاحيات بتتحقق على السيرفر.
   ========================================================= */

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const themeParam = new URLSearchParams(location.search).get('theme');
  const LIGHT_THEME = themeParam === 'light';
  if (themeParam === 'light' || themeParam === 'dark') {
    document.documentElement.dataset.theme = themeParam;
  }
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const PALETTE = ['#FF8A1F', '#F5A623', '#F7B928', '#E8610A', '#FFD27A', '#C46A12', '#E97612'];
  const nf = new Intl.NumberFormat('en-US');

  /* ------------------------------ السبلاش ------------------------------ */
  /* ثانية واحدة من أول رسم، وبعدها بيطلع بحركة قصيرة: الشعار بينزل مكانه في الهيدر
     والمحتوى بيبان. لو البيانات لسه مجتش، الصفحة بتظهر بحالة تحميل خفيفة. */
  function initSplash() {
    /* الحركة والتوقيت كله في CSS (ثانية من أول رسم)، هنا بس تنظيف العنصر
       بعد ما يخلص عشان مايفضلش في الصفحة. */
    const splash = $('splash');
    if (!splash) return;
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    setTimeout(
      () => {
        if (splash.parentNode) splash.parentNode.removeChild(splash);
        document.body.classList.remove('is-booting');
      },
      reduce ? 1300 : 1400
    );
  }
  /* أصل الـ API: على نفس السيرفر بيبقى '' وعلى GitHub Pages بيبقى عنوان السيرفر،
     عشان الصور والملفات اللي جاية من الـ API تتحوّل لعنوان كامل. */
  const API_ROOT = (function () {
    const base = (window.SITE_CONFIG && window.SITE_CONFIG.apiBase) || '/api';
    return String(base).replace(/\/api\/?$/, '');
  })();
  function assetUrl(url) {
    if (!url) return '';
    if (/^(https?:|data:|blob:)/i.test(url)) return url;
    return API_ROOT + (url.charAt(0) === '/' ? url : '/' + url);
  }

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
  const TZ = 'Africa/Cairo';
  function todayISO() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  function dayBefore(iso) {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  function arNoun(n, forms) {
    const abs = Math.abs(n);
    if (abs === 1) return forms[0];
    if (abs === 2) return forms[1];
    if (abs >= 3 && abs <= 10) return forms[2];
    return forms[3];
  }
  function memberNoun(n) {
    return arNoun(n, ['عضو', 'عضوان', 'أعضاء', 'عضوًا']);
  }
  function moveNoun(n) {
    return arNoun(n, ['حركة', 'حركتان', 'حركات', 'حركة']);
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
  function countUp(el, value, delay, fmt) {
    const format = fmt || signed;
    if (reduceMotion || !el) {
      el.textContent = format(value);
      return;
    }
    const start = performance.now() + (delay || 0);
    const duration = 620;
    const from = 0;
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    function frame(now) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      el.textContent = format(Math.round(from + (value - from) * ease(t)));
      if (t < 1) requestAnimationFrame(frame);
      else el.textContent = format(value);
    }
    el.textContent = format(from);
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

  function avatarEl(member, size) {
    const av = document.createElement('span');
    av.className = 'av';
    if (size) {
      av.style.width = size + 'px';
      av.style.height = size + 'px';
      av.style.fontSize = Math.round(size * 0.38) + 'px';
    }
    if (member && member.photo) {
      const img = document.createElement('img');
      img.src = assetUrl(member.photo);
      img.alt = '';
      av.appendChild(img);
    } else {
      av.style.background = `linear-gradient(150deg, ${(member && colorOf(member.id)) || '#FF8A1F'}, #F7B928)`;
      av.textContent = String((member && member.name) || '?').trim().charAt(0);
    }
    return av;
  }

  function renderRank(listEl, rows, onTap, options) {
    listEl.textContent = '';
    const opts = options || {};
    rows.forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'rise';
      li.style.setProperty('--i', String(Math.min(i, 10)));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'row-btn';

      const av = document.createElement('span');
      av.className = 'av';
      av.style.background = `linear-gradient(150deg, ${row.color}, #F7B928)`;
      if (row.photo) {
        const img = document.createElement('img');
        img.src = assetUrl(row.photo);
        img.alt = '';
        img.loading = 'lazy';
        av.appendChild(img);
      } else {
        av.textContent = String(row.name || '?').trim().charAt(0);
      }

      const nm = document.createElement('span');
      nm.className = 'nm';
      const nameEl = document.createElement('span');
      nameEl.className = 'name';
      nameEl.textContent = row.name;
      nm.appendChild(nameEl);
      const subText = row.role || (opts.showLast && row.last ? `آخر حركة ${dayLabel(row.last)}` : '');
      if (subText) {
        const sub = document.createElement('span');
        sub.className = 'sub';
        sub.textContent = subText;
        nm.appendChild(sub);
      }

      /* هدف الشهر الشخصي: شريط رفيع + «12 / 20». من غير هدف مفيش شريط خالص. */
      if (row.target > 0) {
        const prog = document.createElement('span');
        prog.className = 'prog';
        const pbar = document.createElement('span');
        pbar.className = 'bar';
        const pfill = document.createElement('i');
        pfill.style.width = Math.max(0, Math.min(100, Math.round((row.points / row.target) * 100))) + '%';
        pbar.appendChild(pfill);
        const cap = document.createElement('span');
        cap.className = 'prog-cap';
        cap.setAttribute('dir', 'ltr');
        cap.textContent = `${nf.format(Math.max(0, row.points))} / ${nf.format(row.target)}`;
        prog.append(pbar, cap);
        nm.appendChild(prog);
      }

      const pts = document.createElement('span');
      pts.className = 'pts ' + ptsClass(row.points);
      pts.textContent = signed(row.points);
      countUp(pts, row.points, 120 + i * 55);

      const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('class', 'chev');
      chev.setAttribute('viewBox', '0 0 24 24');
      chev.setAttribute('fill', 'none');
      chev.setAttribute('stroke', 'currentColor');
      chev.setAttribute('stroke-width', '1.5');
      chev.setAttribute('stroke-linecap', 'round');
      chev.setAttribute('stroke-linejoin', 'round');
      chev.setAttribute('aria-hidden', 'true');
      chev.innerHTML = '<path d="M14.5 6l-6 6 6 6" />';

      btn.append(av, nm, pts, chev);
      if (onTap) btn.addEventListener('click', () => onTap(row));
      li.appendChild(btn);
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
        role: m.role || '',
        photo: assetUrl(m.photo || ''),
        target: Number(m.monthTarget || 0) || 0,
        last: last.get(m.id) || null,
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ar'));
  }

  function isoShift(iso, days) {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function drawSpark(host, values) {
    host.textContent = '';
    if (!values.length) return;
    const NS = 'http://www.w3.org/2000/svg';
    const W = 100;
    const H = 40;
    const pad = 4;
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const span = max - min || 1;
    const x = (i) => (values.length === 1 ? W / 2 : pad + (i * (W - pad * 2)) / (values.length - 1));
    const y = (v) => H - pad - ((v - min) / span) * (H - pad * 2);

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    const defs = document.createElementNS(NS, 'defs');
    const grad = document.createElementNS(NS, 'linearGradient');
    grad.setAttribute('id', 'sparkFill');
    grad.setAttribute('x1', '0');
    grad.setAttribute('y1', '0');
    grad.setAttribute('x2', '0');
    grad.setAttribute('y2', '1');
    const s1 = document.createElementNS(NS, 'stop');
    s1.setAttribute('offset', '0%');
    s1.setAttribute('stop-color', 'rgba(255,138,31,0.26)');
    const s2 = document.createElementNS(NS, 'stop');
    s2.setAttribute('offset', '100%');
    s2.setAttribute('stop-color', 'rgba(255,138,31,0)');
    grad.append(s1, s2);
    defs.appendChild(grad);
    svg.appendChild(defs);

    const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ');
    const area = document.createElementNS(NS, 'path');
    area.setAttribute('d', `${line} L${x(values.length - 1).toFixed(2)},${H} L${x(0).toFixed(2)},${H} Z`);
    area.setAttribute('fill', 'url(#sparkFill)');
    svg.appendChild(area);

    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', line);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#FF8A1F');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(path);

    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', String(x(0)));
    dot.setAttribute('cy', String(y(values[0])));
    dot.setAttribute('r', '2.6');
    dot.setAttribute('fill', '#FF8A1F');
    svg.appendChild(dot);

    host.appendChild(svg);
  }

  function renderHero(rows, monthRows) {
    const ids = new Set(rows.map((r) => r.id));
    const entries = (monthRows || state.data.entries).filter((e) => ids.has(e.memberId));
    const total = rows.reduce((sum, r) => sum + r.points, 0);

    const today = todayISO();
    const week = [];
    for (let i = 6; i >= 0; i -= 1) week.push(isoShift(today, -i));
    const weekSet = new Set(week);
    const prevSet = new Set(week.map((d) => isoShift(d, -7)));
    const sumOf = (set) =>
      entries.filter((e) => set.has(e.date)).reduce((sum, e) => sum + e.points, 0);
    const weekPts = sumOf(weekSet);
    const prevPts = sumOf(prevSet);

    const monthKeyNow = monthKey(today);
    const monthMoves = entries.filter((e) => monthKey(e.date) === monthKeyNow).length;

    const totalEl = $('heroTotal');
    if (totalEl) countUp(totalEl, total, 80, (v) => nf.format(v));

    const delta = $('heroDelta');
    if (delta) {
      if (weekPts === 0) {
        delta.hidden = true;
      } else {
        delta.hidden = false;
        delta.className = 'delta-pill ' + (weekPts > 0 ? 'plus' : 'minus');
        delta.textContent = '';
        const num = document.createElement('b');
        num.setAttribute('dir', 'ltr');
        num.textContent = signed(weekPts);
        const txt = document.createElement('span');
        txt.textContent = 'في 7 أيام';
        delta.append(num, txt);
      }
    }

    // خط صغير لآخر 7 أيام: من رصيد بداية الأسبوع لحد النهارده
    const start = total - weekPts;
    const line = [start];
    let running = start;
    week.forEach((d) => {
      running += entries.filter((e) => e.date === d).reduce((sum, e) => sum + e.points, 0);
      line.push(running);
    });
    if ($('heroSpark')) drawSpark($('heroSpark'), line.slice().reverse());

    if ($('heroMembers')) $('heroMembers').textContent = nf.format(rows.length);
    if ($('heroMonth')) $('heroMonth').textContent = nf.format(monthMoves);
    if ($('heroMembersLabel')) $('heroMembersLabel').textContent = memberNoun(rows.length);
    if ($('heroMonthLabel')) $('heroMonthLabel').textContent = `${moveNoun(monthMoves)} هذا الشهر`;
    if (prevPts === 0 && weekPts === 0 && delta) delta.hidden = true;
  }

  function renderTeam() {
    if (!state.data) return;
    const members = activeMembers();
    const scoped = monthEntries();
    const rows = rankRows(scoped);
    renderHero(rows, scoped);
    renderRank($('rankList'), rows, (row) => openMember(row.id), {
      showLast: true,
      peak: rows.length ? Math.max(1, rows[0].points) : 1,
    });
    $('rankList').hidden = rows.length === 0;
    $('teamEmpty').hidden = rows.length > 0;
    renderArchive();
  }

  function renderArchive() {
    const list = $('archiveList');
    if (!list) return;
    const months = (state.data && state.data.months) || [];
    list.textContent = '';
    if ($('archiveTitle')) $('archiveTitle').hidden = months.length === 0;
    list.hidden = months.length === 0;
    months.forEach((m) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'row-btn archive-row';
      const nm = document.createElement('span');
      nm.className = 'nm';
      const nameEl = document.createElement('span');
      nameEl.className = 'name';
      nameEl.textContent = monthLabel(m.period);
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = m.top_member_name
        ? `أعلى عضو ${m.top_member_name} · ${nf.format(m.entry_count)} ${moveNoun(m.entry_count)}`
        : `${nf.format(m.entry_count)} ${moveNoun(m.entry_count)}`;
      nm.append(nameEl, sub);
      const pts = document.createElement('span');
      pts.className = 'pts';
      pts.textContent = nf.format(m.total_points);
      const unit = document.createElement('span');
      unit.className = 'pts-unit';
      unit.textContent = 'نقطة';
      pts.appendChild(unit);
      const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('class', 'chev');
      chev.setAttribute('viewBox', '0 0 24 24');
      chev.setAttribute('fill', 'none');
      chev.setAttribute('stroke', 'currentColor');
      chev.setAttribute('stroke-width', '1.5');
      chev.setAttribute('stroke-linecap', 'round');
      chev.setAttribute('stroke-linejoin', 'round');
      chev.innerHTML = '<path d="M14.5 6l-6 6 6 6" />';
      btn.append(nm, pts, chev);
      btn.addEventListener('click', () => openMonth(m.id));
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  async function openMonth(id) {
    const body = $('monthSheetBody');
    const title = $('monthSheetTitle');
    body.textContent = '';
    title.textContent = 'شهر مقفول';
    openSheet('monthSheet');
    let payload = null;
    try {
      payload = await window.API.period(id);
    } catch (err) {
      body.appendChild(errLine(err.message));
      return;
    }
    const p = payload.period;
    title.textContent = monthLabel(p.period);

    const stats = document.createElement('div');
    stats.className = 'p-stats';
    [
      [nf.format(p.total_points), 'إجمالي النقاط'],
      [nf.format(p.entry_count), moveNoun(p.entry_count)],
      [p.top_member_name || '—', 'أعلى عضو'],
    ].forEach(([value, label]) => {
      const box = document.createElement('div');
      const n = document.createElement('div');
      n.className = 'n';
      n.textContent = value;
      const l = document.createElement('div');
      l.className = 'l';
      l.textContent = label;
      box.append(n, l);
      stats.appendChild(box);
    });
    body.appendChild(stats);

    const rank = (p.members || []).slice().sort((a, b) => b.points - a.points);
    const rankWrap = document.createElement('ol');
    rankWrap.className = 'rank mini-rank';
    rank.forEach((m) => {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'row-btn static';
      const nm = document.createElement('span');
      nm.className = 'nm';
      const nameEl = document.createElement('span');
      nameEl.className = 'name';
      nameEl.textContent = m.name;
      nm.appendChild(nameEl);
      const pts = document.createElement('span');
      pts.className = 'pts ' + ptsClass(m.points);
      pts.textContent = signed(m.points);
      row.append(nm, pts);
      li.appendChild(row);
      rankWrap.appendChild(li);
    });
    body.appendChild(rankWrap);

    const note = document.createElement('p');
    note.className = 'meta';
    note.textContent = 'الشهر ده مقفول — الأرقام للقراءة بس.';
    body.appendChild(note);

    if ((payload.entries || []).length) {
      const ul = document.createElement('ul');
      ul.className = 'mini';
      payload.entries.forEach((e) => {
        const member = (state.data.members || []).find((m) => m.id === e.member_id);
        const li = document.createElement('li');
        const left = document.createElement('div');
        const reason = document.createElement('div');
        reason.className = 'm-reason';
        reason.textContent = (member ? member.name + ' · ' : '') + reasonLabel(e.reason_id);
        const date = document.createElement('div');
        date.className = 'm-date';
        date.textContent = dayLabelYear(e.entry_date) + (e.note ? ` · ${e.note}` : '');
        left.append(reason, date);
        const pts = document.createElement('span');
        pts.className = 'm-pts ' + ptsClass(e.points);
        pts.textContent = signed(e.points);
        li.append(left, pts);
        ul.appendChild(li);
      });
      body.appendChild(ul);
    }
  }

  function errLine(message) {
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = message;
    return p;
  }

  /* ------------------------------ المؤشرات ------------------------------ */

  function monthKeys() {
    const set = new Set(state.data.entries.map((e) => monthKey(e.date)));
    return Array.from(set).sort().reverse();
  }

  function monthEntries() {
    const cm = (state.data && state.data.currentMonth) || monthKey(todayISO());
    return state.data.entries.filter((e) => monthKey(e.date) === cm);
  }

  function currentMonthLabel() {
    const cm = (state.data && state.data.currentMonth) || monthKey(todayISO());
    return monthLabel(cm);
  }

  function cumulativeByDate(entries) {
    const realDates = Array.from(new Set(entries.map((e) => e.date))).sort();
    if (!realDates.length) return { dates: [], realDates: [] };
    const dates = [dayBefore(realDates[0])].concat(realDates);
    return { dates, realDates };
  }

  function lineSeries(id, color, dates, valueAt, extra) {
    let running = 0;
    const values = dates.map((d) => {
      const v = valueAt(d);
      running += v;
      return running;
    });
    return Object.assign({ id, name: id, color, values, weight: 2 }, extra || {});
  }

  function drawChart(host, dates, series, opts) {
    if (!host) return;
    host.textContent = '';
    window.Charts.render(host, Object.assign({
      dates,
      series,
      mode: state.mode,
      smooth: state.mode === 'cumulative',
      formatDate: (iso) => {
        const p = parseDate(iso);
        return `${p.d}/${p.m}`;
      },
    }, opts || {}));
  }

  function renderKpi() {
    if (!state.data) return;
    const entries = monthEntries();
    const members = activeMembers();
    const memberIds = new Set(members.map((m) => m.id));
    const scoped = entries.filter((e) => memberIds.has(e.memberId));

    $('modeSeg')
      .querySelectorAll('button')
      .forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));

    if ($('kpiMonthLabel')) $('kpiMonthLabel').textContent = currentMonthLabel();

    const hasData = scoped.length > 0;
    ['chartHost'].forEach((id) => {
      if ($(id)) $(id).hidden = !hasData;
    });
    if ($('kpiStatsCard')) $('kpiStatsCard').hidden = !hasData;
    if ($('kpiEmpty')) $('kpiEmpty').hidden = hasData;
    if ($('legend')) $('legend').hidden = !hasData;
    if ($('chartHint')) $('chartHint').hidden = !hasData;

    const { dates } = cumulativeByDate(scoped);

    if (hasData) {
      /* ---------- نقاط الفريق: كل الأعضاء على رسم واحد + خط الإجمالي ---------- */
      const teamSeries = [];
      /* خط الفريق بيتضاف الآخر عشان يترسم فوق خطوط الأعضاء ومايتغطاش */
      if (state.mode === 'cumulative') {
        let teamRunning = 0;
        const teamValues = dates.map((d) => {
          teamRunning += scoped.filter((e) => e.date === d).reduce((sum, e) => sum + e.points, 0);
          return teamRunning;
        });
        members.forEach((m) => {
          let running = 0;
          const values = dates.map((d) => {
            running += scoped
              .filter((e) => e.date === d && e.memberId === m.id)
              .reduce((sum, e) => sum + e.points, 0);
            return running;
          });
          teamSeries.push({ id: m.id, name: m.name, color: colorOf(m.id), weight: 2, values });
        });
        teamSeries.push({
          id: 'team',
          name: 'الفريق',
          color: LIGHT_THEME ? '#17131C' : '#F6F1EC',
          weight: 3.2,
          bubble: true,
          values: teamValues,
        });
      } else {
        /* كل يوم: نفس الخطوط، بس كل نقطة هي نقاط اليوم نفسه مش المجموع */
        const dayTeam = dates.map((d) =>
          scoped.filter((e) => e.date === d).reduce((sum, e) => sum + e.points, 0)
        );
        members.forEach((m) => {
          teamSeries.push({
            id: m.id,
            name: m.name,
            color: colorOf(m.id),
            weight: 2,
            values: dates.map((d) =>
              scoped.filter((e) => e.date === d && e.memberId === m.id).reduce((sum, e) => sum + e.points, 0)
            ),
          });
        });
        teamSeries.push({
          id: 'team',
          name: 'الفريق',
          color: LIGHT_THEME ? '#17131C' : '#F6F1EC',
          weight: 3.2,
          bubble: true,
          values: dayTeam,
        });
      }
      drawChart($('chartHost'), dates, teamSeries, { highlight: state.highlight });

      if ($('chartHint')) {
        $('chartHint').textContent =
          state.mode === 'daily'
            ? 'كل نقطة هي نقاط العضو في اليوم، والخط بيوصل بينها. دوس على اسم عضو تبرز خطه.'
            : 'كل الأعضاء على رسم واحد، والخط الفاتح إجمالي الفريق. دوس على اسم عضو تبرز خطه، ودوس تاني ترجع للكل.';
      }

      const legend = $('legend');
      if (legend) {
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
          val.className = 'val ' + ptsClass(scopeTotals.get(m.id) || 0);
          val.textContent = signed(scopeTotals.get(m.id) || 0);
          b.append(dot, nm, val);
          b.addEventListener('click', () => {
            state.highlight = state.highlight === m.id ? null : m.id;
            renderKpi();
          });
          legend.appendChild(b);
        });
      }
    }

    /* ---------- أرقام الفترة ---------- */
    const scopeTotals = totalsOf(scoped);
    const scopeTotal = Array.from(scopeTotals.values()).reduce((a, b) => a + b, 0);
    let leader = null;
    members.forEach((m) => {
      const v = scopeTotals.get(m.id) || 0;
      if (!leader || v > leader.points) leader = { name: m.name, points: v };
    });
    if ($('kpiStatPoints')) $('kpiStatPoints').textContent = nf.format(scopeTotal);
    if ($('kpiStatMoves')) $('kpiStatMoves').textContent = nf.format(scoped.length);
    if ($('kpiStatMovesLabel')) $('kpiStatMovesLabel').textContent = moveNoun(scoped.length);
    if ($('kpiStatTop')) $('kpiStatTop').textContent = leader && leader.points ? leader.name : '—';

    /* ---------- هدف الشهر (اختياري) ---------- */
    const target = Number(state.data.target || 0);
    const ringCard = document.querySelector('.ring-card');
    const hasTarget = target > 0;
    if (ringCard) ringCard.hidden = !hasTarget;
    const pct = hasTarget ? Math.max(0, Math.min(100, Math.round((scopeTotal / target) * 100))) : 0;
    const ring = $('kpiRing');
    if (ring && hasTarget) {
      ring.textContent = '';
      const size = 108;
      const stroke = 7;
      const r = (size - stroke) / 2;
      const c = 2 * Math.PI * r;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
      svg.style.transform = 'rotate(-90deg)';
      const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      track.setAttribute('cx', String(size / 2));
      track.setAttribute('cy', String(size / 2));
      track.setAttribute('r', String(r));
      track.setAttribute('fill', 'none');
      track.setAttribute('stroke', LIGHT_THEME ? 'rgba(20,17,24,.14)' : 'rgba(255,255,255,.12)');
      track.setAttribute('stroke-width', String(stroke));
      track.setAttribute('stroke-dasharray', '2 5');
      const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      arc.setAttribute('cx', String(size / 2));
      arc.setAttribute('cy', String(size / 2));
      arc.setAttribute('r', String(r));
      arc.setAttribute('fill', 'none');
      arc.setAttribute('stroke', '#FF8A1F');
      arc.setAttribute('stroke-width', String(stroke));
      arc.setAttribute('stroke-linecap', 'round');
      arc.setAttribute('stroke-dasharray', String(c));
      arc.setAttribute('stroke-dashoffset', String(c));
      svg.append(track, arc);
      ring.appendChild(svg);
      const mid = document.createElement('div');
      mid.className = 'ring-mid';
      const p = document.createElement('div');
      p.className = 'ring-pct';
      p.textContent = pct + '%';
      mid.appendChild(p);
      ring.appendChild(mid);
      const cap = document.createElement('div');
      cap.className = 'ring-cap';
      cap.textContent = `من هدف ${nf.format(target)} نقطة`;
      ring.appendChild(cap);
      requestAnimationFrame(() => {
        arc.style.transition = 'stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)';
        arc.setAttribute('stroke-dashoffset', String(c * (1 - pct / 100)));
      });
    }
  }

  function renderActivity() {
    if (!state.data) return;
    const feed = $('feed');
    feed.textContent = '';

    const entries = monthEntries().slice().sort((a, b) => {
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
      opt.textContent = r.custom ? 'مخصص' : `${r.label} · \u200E${signed(r.points)}\u200E`;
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
      li.appendChild(avatarEl(m, 40));

      const mid = document.createElement('div');
      const nm = document.createElement('div');
      nm.className = 'p-name';
      nm.textContent = m.name;
      const role = document.createElement('div');
      role.className = 'p-role';
      role.textContent = m.role || 'من غير مسمى';
      mid.append(nm, role);

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn tiny ghost';
      edit.textContent = 'تعديل';
      edit.addEventListener('click', () => openProfileEditor(m.id));

      li.append(mid, edit);
      list.appendChild(li);
    });
    $('membersCount').textContent = `(${nf.format((state.data.members || []).length)})`;
    if ($('targetInput') && document.activeElement !== $('targetInput')) {
      $('targetInput').value = state.data.target ? String(state.data.target) : '';
    }

    const hasSample =
      (state.data.members || []).some((m) => m.sample) || (state.data.entries || []).some((e) => e.sample);
    $('clearSampleBtn').hidden = !hasSample;
    renderAlerts();
  }

  /* ------------------------------ التنبيهات ------------------------------ */

  function daysBetween(fromIso, toIso) {
    const a = new Date(`${fromIso}T00:00:00Z`).getTime();
    const b = new Date(`${toIso}T00:00:00Z`).getTime();
    return Math.round((b - a) / 86400000);
  }

  function alertRow(opts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'alert-row';
    const nm = document.createElement('span');
    nm.className = 'alert-nm';
    const name = document.createElement('span');
    name.className = 'alert-name';
    name.textContent = opts.title;
    nm.appendChild(name);
    if (opts.sub) {
      const sub = document.createElement('span');
      sub.className = 'alert-sub';
      sub.textContent = opts.sub;
      nm.appendChild(sub);
    }
    const val = document.createElement('span');
    val.className = 'alert-val' + (opts.valueClass ? ' ' + opts.valueClass : '');
    if (opts.unit) {
      /* الرقم على اليمين والوحدة على الشمال، زي ما العربي بيتقري */
      const num = document.createElement('b');
      num.setAttribute('dir', 'ltr');
      num.textContent = opts.value;
      const unit = document.createElement('span');
      unit.className = 'alert-unit';
      unit.textContent = opts.unit;
      val.append(num, unit);
    } else {
      val.setAttribute('dir', 'ltr');
      val.textContent = opts.value;
    }
    btn.append(nm, val);
    btn.addEventListener('click', () => openMember(opts.memberId));
    return btn;
  }

  function alertGroup(label, rows) {
    const box = document.createElement('div');
    box.className = 'alert-group';
    const head = document.createElement('div');
    head.className = 'alert-head';
    head.textContent = label;
    box.appendChild(head);
    rows.forEach((r) => box.appendChild(r));
    return box;
  }

  function renderAlerts() {
    const body = $('alertsBody');
    if (!body || !state.data) return;
    body.textContent = '';

    const today = todayISO();
    const cm = state.data.currentMonth || monthKey(today);
    const members = activeMembers();
    const byId = new Map(members.map((m) => [m.id, m]));

    /* خصومات الشهر: مجموع النقاط السالبة لكل عضو، وآخر بند اتخصم منه. */
    const deductions = new Map();
    const lastSeen = new Map();
    state.data.entries.forEach((e) => {
      if (!byId.has(e.memberId)) return;
      const current = lastSeen.get(e.memberId);
      if (!current || e.date > current) lastSeen.set(e.memberId, e.date);
      if (e.points >= 0 || monthKey(e.date) !== cm) return;
      const row = deductions.get(e.memberId) || { points: 0, count: 0, reason: '', date: '' };
      row.points += e.points;
      row.count += 1;
      if (!row.date || e.date >= row.date) {
        row.date = e.date;
        row.reason = reasonLabel(e.reasonId);
      }
      deductions.set(e.memberId, row);
    });

    /* آخر حركة لكل عضو: 3 أيام أو أكتر = تنبيه. */
    const stale = [];
    members.forEach((m) => {
      const day = lastSeen.get(m.id);
      if (!day) {
        stale.push({ m, days: null });
        return;
      }
      const days = daysBetween(day, today);
      if (days >= 3) stale.push({ m, days });
    });
    stale.sort((a, b) => (b.days === null ? 9999 : b.days) - (a.days === null ? 9999 : a.days));

    if (!deductions.size && !stale.length) {
      const quiet = document.createElement('p');
      quiet.className = 'alerts-empty';
      quiet.textContent = 'مفيش تنبيهات دلوقتي — مفيش خصومات الشهر ده، وكل الأعضاء مسجّلين في آخر 3 أيام.';
      body.appendChild(quiet);
      return;
    }

    if (deductions.size) {
      const rows = Array.from(deductions.entries())
        .sort((a, b) => a[1].points - b[1].points)
        .map(([id, d]) => {
          const m = byId.get(id);
          const sub = d.reason + (d.count > 1 ? ` · ${nf.format(d.count)} خصومات` : '');
          return alertRow({
            memberId: id,
            title: m ? m.name : '',
            sub,
            value: signed(d.points),
            valueClass: 'minus',
          });
        });
      body.appendChild(alertGroup('خصومات الشهر', rows));
    }

    if (stale.length) {
      const rows = stale.map(({ m, days }) =>
        alertRow({
          memberId: m.id,
          title: m.name,
          sub: days === null ? 'لسه مفيش أي حركة' : `آخر حركة من ${nf.format(days)} ${arNoun(days, ['يوم', 'يومين', 'أيام', 'يوم'])}`,
          value: days === null ? '—' : nf.format(days),
          unit: days === null ? '' : arNoun(days, ['يوم', 'يومين', 'أيام', 'يوم']),
          valueClass: 'muted',
        })
      );
      body.appendChild(alertGroup('من غير حركة 3 أيام', rows));
    }
  }

  /* ------------------------------ تقرير الأسبوع ------------------------------ */

  function buildReportData() {
    const today = todayISO();
    const start = isoShift(today, -6);
    const cm = (state.data && state.data.currentMonth) || monthKey(today);
    const ids = new Set(activeMembers().map((m) => m.id));
    const week = state.data.entries.filter(
      (e) => ids.has(e.memberId) && e.date >= start && e.date <= today
    );
    const totals = totalsOf(week);
    const rows = activeMembers()
      .map((m) => ({
        id: m.id,
        name: m.name,
        points: totals.get(m.id) || 0,
        initial: String(m.name || '?').trim().charAt(0),
        color: colorOf(m.id),
        photo: assetUrl(m.photo || ''),
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ar'));

    const mark = document.querySelector('img.mark');
    return {
      monthName: monthLabel(cm),
      weekRange: `${start.replace(/-/g, '/')} – ${today.replace(/-/g, '/')}`,
      weekLabel: 'آخر 7 أيام',
      teamPoints: rows.reduce((sum, r) => sum + r.points, 0),
      entryCount: week.length,
      topName: rows.length && rows[0].points > 0 ? rows[0].name : '',
      top: rows.slice(0, 3),
      logoUrl: mark ? mark.src : '',
      fileName: `soony-week-${start}_${today}.png`,
    };
  }

  async function openReport() {
    const btn = $('reportBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'بجهّز الصورة…';
    }
    try {
      const data = buildReportData();
      const result = await window.WeeklyReport.build(data);
      const url = URL.createObjectURL(result.blob);
      const body = $('reportBody');
      body.textContent = '';

      const img = document.createElement('img');
      img.className = 'report-img';
      img.src = url;
      img.alt = 'تقرير الأسبوع';
      body.appendChild(img);

      const name = document.createElement('p');
      name.className = 'meta report-name';
      name.setAttribute('dir', 'ltr');
      name.textContent = data.fileName;
      body.appendChild(name);

      const download = document.createElement('a');
      download.className = 'btn primary wide';
      download.href = url;
      download.download = data.fileName;
      download.textContent = 'تنزيل الصورة';
      body.appendChild(download);

      const file = new File([result.blob], data.fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        const share = document.createElement('button');
        share.type = 'button';
        share.className = 'btn ghost wide';
        share.textContent = 'مشاركة';
        share.addEventListener('click', async () => {
          try {
            await navigator.share({ files: [file], title: 'تقرير الأسبوع' });
          } catch (err) {
            /* المستخدم قفل المشاركة — مش خطأ */
          }
        });
        body.appendChild(share);
      }

      openSheet('reportSheet');
    } catch (err) {
      toast(err && err.message ? err.message : 'مش قادر أجهّز التقرير. جرّب تاني.');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'تجهيز صورة التقرير';
      }
    }
  }

  /* ------------------------------ الشيتات ------------------------------ */

  function targetBlock(points, target) {
    const box = document.createElement('div');
    box.className = 'prog-block';
    const top = document.createElement('div');
    top.className = 'prog-top';
    const label = document.createElement('span');
    label.textContent = 'هدف الشهر';
    const val = document.createElement('b');
    val.setAttribute('dir', 'ltr');
    val.textContent = `${nf.format(Math.max(0, points))} / ${nf.format(target)}`;
    top.append(label, val);
    const bar = document.createElement('span');
    bar.className = 'bar';
    const fill = document.createElement('i');
    fill.style.width = Math.max(0, Math.min(100, Math.round((points / target) * 100))) + '%';
    bar.appendChild(fill);
    box.append(top, bar);
    return box;
  }

  function monthPointsOf(id) {
    const cm = (state.data && state.data.currentMonth) || monthKey(todayISO());
    return state.data.entries
      .filter((e) => e.memberId === id && monthKey(e.date) === cm)
      .reduce((sum, e) => sum + e.points, 0);
  }

  function openMember(id) {
    const m = memberById(id);
    if (!m) return;
    const rows = rankRows(state.data.entries);
    const rank = rows.findIndex((r) => r.id === id) + 1;
    const row = rows.find((r) => r.id === id) || { points: 0 };
    const entries = state.data.entries
      .filter((e) => e.memberId === id)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    $('memberSheetTitle').textContent = 'البروفايل';
    const body = $('memberSheetBody');
    body.textContent = '';

    const head = document.createElement('div');
    head.className = 'p-head';
    const info = document.createElement('div');
    const nm = document.createElement('div');
    nm.className = 'p-name';
    nm.textContent = m.name;
    const role = document.createElement('div');
    role.className = 'p-role';
    role.textContent = m.role || 'عضو في الفريق';
    info.append(nm, role);
    head.append(avatarEl(m, 64), info);
    body.appendChild(head);

    const stats = document.createElement('div');
    stats.className = 'p-stats';
    [
      [nf.format(row.points), 'إجمالي النقاط'],
      [rank ? String(rank) : '—', 'الترتيب'],
      [nf.format(entries.length), moveNoun(entries.length)],
    ].forEach(([value, label]) => {
      const box = document.createElement('div');
      const n = document.createElement('div');
      n.className = 'n';
      n.textContent = value;
      const l = document.createElement('div');
      l.className = 'l';
      l.textContent = label;
      box.append(n, l);
      stats.appendChild(box);
    });
    body.appendChild(stats);

    if (m.monthTarget > 0) body.appendChild(targetBlock(monthPointsOf(id), m.monthTarget));

    const facts = [];
    if (m.joinedAt) facts.push(`انضم ${dayLabelYear(m.joinedAt)}`);
    if (row.last) facts.push(`آخر حركة ${dayLabel(row.last)}`);
    if (m.notes) facts.push(m.notes);
    if (facts.length) {
      const meta = document.createElement('p');
      meta.className = 'meta';
      meta.style.margin = '0';
      meta.textContent = facts.join(' · ');
      body.appendChild(meta);
    }

    if (entries.length) {
      const ul = document.createElement('ul');
      ul.className = 'mini';
      entries.slice(0, 8).forEach((e) => {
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
    } else {
      const empty = document.createElement('p');
      empty.className = 'meta';
      empty.style.margin = '0';
      empty.textContent = 'لسه مفيش حركات للعضو ده.';
      body.appendChild(empty);
    }

    if (state.admin) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn primary wide';
      edit.textContent = 'تعديل البروفايل';
      edit.addEventListener('click', () => openProfileEditor(id));
      body.appendChild(edit);
    }

    openSheet('memberSheet');
  }

  /* --------------------------- تعديل البروفايل --------------------------- */

  let photoDraft;

  function renderPhotoPreview(photo) {
    const prev = $('pfPreview');
    prev.textContent = '';
    if (photo) {
      const img = document.createElement('img');
      img.src = assetUrl(photo);
      img.alt = '';
      prev.appendChild(img);
    } else {
      prev.textContent = String($('pfName').value || '?').trim().charAt(0);
    }
  }

  function openProfileEditor(id) {
    const m = memberById(id);
    if (!m) return;
    photoDraft = undefined;
    $('pfId').value = id;
    $('pfName').value = m.name;
    $('pfRole').value = m.role || '';
    $('pfJoined').value = m.joinedAt || '';
    $('pfNotes').value = m.notes || '';
    $('pfTarget').value = m.monthTarget > 0 ? String(m.monthTarget) : '';
    $('pfErr').hidden = true;
    renderPhotoPreview(m.photo || '');
    closeSheet('memberSheet');
    openSheet('profileEditSheet');
  }

  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const size = 400;
          const scale = Math.max(size / img.width, size / img.height);
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = () => reject(new Error('الصورة مش مقروءة. جرّب صورة تانية.'));
        img.src = String(reader.result);
      };
      reader.onerror = () => reject(new Error('مش قادر أقرا الملف.'));
      reader.readAsDataURL(file);
    });
  }

  async function saveProfile(event) {
    event.preventDefault();
    const id = $('pfId').value;
    const name = $('pfName').value.trim();
    const errEl = $('pfErr');
    errEl.hidden = true;
    if (!name) {
      errEl.hidden = false;
      errEl.textContent = 'الاسم مطلوب.';
      return;
    }
    try {
      let snapshot = await window.API.updateMember(id, {
        name,
        role: $('pfRole').value.trim(),
        joinedAt: $('pfJoined').value || '',
        notes: $('pfNotes').value.trim(),
        monthTarget: $('pfTarget').value === '' ? 0 : Number($('pfTarget').value),
      });
      if (photoDraft !== undefined) {
        snapshot = await window.API.memberPhoto(id, photoDraft);
      }
      state.data = snapshot;
      afterData();
      closeSheet('profileEditSheet');
      toast('اتحفظ البروفايل');
    } catch (err) {
      if (
        handleAuthError(err, errEl, () => {
          if (!$('profileEditSheet').hidden) $('profileForm').requestSubmit();
        })
      ) {
        return;
      }
      errEl.hidden = false;
      errEl.textContent = err.message;
    }
  }

  async function deleteMemberFromProfile() {
    const id = $('pfId').value;
    const m = memberById(id);
    if (!m) return;
    if (!window.confirm(`حذف ${m.name}؟ كل نقاطه هتتشال معاه.`)) return;
    try {
      state.data = await window.API.deleteMember(id);
      afterData();
      closeSheet('profileEditSheet');
      toast('اتحذف');
    } catch (err) {
      if (!handleAuthError(err)) toast(err.message);
    }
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

  let pendingRetry = null;

  function handleAuthError(err, errEl, retry) {
    if (!err || (err.status !== 401 && err.status !== 403)) return false;
    const message =
      err.status === 401
        ? 'الجلسة انتهت. سجّل دخول تاني وهنكمّل الحفظ اللي كنت بتعمله.'
        : 'الطلب اترفض لأن الجلسة مش سارية. سجّل دخول تاني وجرّب تاني.';
    state.admin = false;
    $('loginBtn').hidden = false;
    $('adminChip').hidden = true;
    if ($('adminPill')) $('adminPill').hidden = true;
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = message;
    }
    pendingRetry = typeof retry === 'function' ? retry : null;
    if (!errEl) toast(message);
    openSheet('loginSheet');
    return true;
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
      $('adminPill').hidden = false;
      closeSheet('loginSheet');
      toast('أهلاً بيك');
      renderActivity();
      const retry = pendingRetry;
      pendingRetry = null;
      if (retry) {
        retry();
      } else {
        setView('admin');
      }
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  }

  async function logout() {
    if ($('adminPill')) $('adminPill').hidden = true;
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
    document.querySelectorAll('.pill').forEach((t) => {
      t.classList.toggle('on', t.dataset.view === name);
    });
    if (name === 'admin') renderAdmin();
    if (name === 'kpi') renderKpi();
    window.scrollTo(0, 0);
  }

  function updateHeadSub() {
    const sub = $('headSub');
    if (!sub || !state.data) return;
    let stamp = '';
    try {
      stamp = clockFmt.format(new Date(state.data.updatedAt || Date.now()));
    } catch (err) {
      stamp = '';
    }
    sub.textContent = stamp ? `آخر تحديث ${stamp}` : 'النقاط والتقييم';
  }

  function afterData() {
    document.body.classList.remove('is-loading');
    buildColors();
    updateHeadSub();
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
        $('adminPill').hidden = false;
      }
      $('fDate').value = todayISO();
      afterData();
    } catch (err) {
      document.body.classList.remove('is-loading');
      $('errBanner').hidden = false;
      $('errText').textContent = err.message || 'مش قادر أحمّل البيانات.';
      const lead = $('headSub');
      if (lead) lead.textContent = 'مش قادر أحمّل البيانات.';
    }
  }

  function wire() {
    document.querySelectorAll('.pill').forEach((tab) => {
      tab.addEventListener('click', () => setView(tab.dataset.view));
    });
    $('adminChip').addEventListener('click', () => setView('admin'));
    $('loginBtn').addEventListener('click', () => {
      $('loginErr').hidden = true;
      openSheet('loginSheet');
      setTimeout(() => $('loginPw').focus(), 50);
    });
    $('retryBtn').addEventListener('click', boot);
    $('targetForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        state.data = await window.API.saveTarget($('targetInput').value);
        afterData();
        toast('اتحفظ الهدف');
      } catch (err) {
        if (!handleAuthError(err)) toast(err.message);
      }
    });
    $('profileForm').addEventListener('submit', saveProfile);
    if ($('reportBtn')) $('reportBtn').addEventListener('click', openReport);
    $('pfDelete').addEventListener('click', deleteMemberFromProfile);
    $('pfPhoto').addEventListener('change', async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      try {
        photoDraft = await shrinkImage(file);
        renderPhotoPreview(photoDraft);
      } catch (err) {
        $('pfErr').hidden = false;
        $('pfErr').textContent = err.message;
      }
    });
    $('pfPhotoClear').addEventListener('click', () => {
      photoDraft = '';
      renderPhotoPreview('');
    });
    $('pfName').addEventListener('input', () => {
      if (photoDraft === '' || photoDraft === undefined) renderPhotoPreview('');
    });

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
  initSplash();
  boot();
})();
