/* =========================================================
   charts.js — رسم بياني واحد (SVG) بدون أي مكتبات.
   كل خطوط الفريق فوق بعض في نفس المساحة، وكل خط فيه:
   منحنى ناعم + سهم في الآخر + نقاط + اسم العضو في آخر خطه.
   الضغط على أي خط (أو اسمه أو الشريحة اللي فوق) بيفرزه،
   والضغط تاني بيلغي الإبراز.
   المحور الأفقي من اليمين (الأقدم) للشمال (الأحدث) زي اتجاه الصفحة.
   ========================================================= */

(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const FONT = "'Tajawal', system-ui, sans-serif";
  const nf = new Intl.NumberFormat('en-US');
  const DIM = '#6e5f52';

  function svgEl(name, attrs, children) {
    const node = document.createElementNS(NS, name);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        if (attrs[key] === null || attrs[key] === undefined) continue;
        node.setAttribute(key, attrs[key]);
      }
    }
    if (children) {
      for (const child of children) if (child) node.appendChild(child);
    }
    return node;
  }

  function text(content, attrs) {
    const node = svgEl('text', attrs);
    node.textContent = content;
    return node;
  }

  /** منحنى ناعم يعدّي على كل النقط (Catmull-Rom → Bézier). */
  function smoothPath(points, tension) {
    if (!points.length) return '';
    if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
    const k = (tension === undefined ? 1 : tension) / 6;
    let d = `M ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i - 1] || points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) * k;
      const c1y = p1.y + (p2.y - p0.y) * k;
      const c2x = p2.x - (p3.x - p1.x) * k;
      const c2y = p2.y - (p3.y - p1.y) * k;
      d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    return d;
  }

  function niceMax(value) {
    if (!value || value <= 0) return 10;
    const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
    const steps = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (const step of steps) {
      const candidate = step * magnitude;
      if (candidate >= value) return candidate;
    }
    return 10 * magnitude;
  }

  function defsFor(svg, entries) {
    const defs = svgEl('defs');
    entries.forEach((entry) => {
      if (entry.type === 'gradient') {
        const grad = svgEl('linearGradient', { id: entry.id, x1: '0', y1: '0', x2: '0', y2: '1' });
        grad.appendChild(svgEl('stop', { offset: '0', 'stop-color': entry.color, 'stop-opacity': entry.from }));
        grad.appendChild(svgEl('stop', { offset: '1', 'stop-color': entry.color, 'stop-opacity': '0' }));
        defs.appendChild(grad);
      }
      if (entry.type === 'arrow') {
        const marker = svgEl('marker', {
          id: entry.id,
          viewBox: '0 0 10 10',
          refX: '8.6',
          refY: '5',
          markerWidth: '5.2',
          markerHeight: '5.2',
          orient: 'auto',
          markerUnits: 'strokeWidth',
        });
        marker.appendChild(svgEl('path', { d: 'M 0.6 0.9 L 9 5 L 0.6 9.1 z', fill: entry.color }));
        defs.appendChild(marker);
      }
    });
    svg.appendChild(defs);
  }

  function animate(path) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let length = 0;
    try {
      length = path.getTotalLength();
    } catch (err) {
      return;
    }
    if (!length) return;
    path.style.strokeDasharray = String(length);
    path.style.strokeDashoffset = String(length);
    path.style.transition = 'stroke-dashoffset 800ms cubic-bezier(0.22, 0.61, 0.36, 1)';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        path.style.strokeDashoffset = '0';
      });
    });
  }

  /* ---------------------------------------------------------------
     الرسم الواحد: كل الخطوط فوق بعض + إبراز بالضغط
     options: { id, dates, series:[{id,name,color,values}],
                formatDate, formatShortDate, selectedId, onSelect }
     --------------------------------------------------------------- */

  function renderCombined(host, options) {
    const dates = options.dates || [];
    const series = (options.series || []).filter((s) => s && s.values && s.values.length);
    host.innerHTML = '';
    if (!dates.length || !series.length) return;

    const selectedId = options.selectedId || null;
    const width = Math.max(
      280,
      Math.round(host.clientWidth || (host.parentElement && host.parentElement.clientWidth) || 720)
    );
    const isNarrow = width < 560;
    const padLeft = isNarrow ? 74 : 104; // مكان أسماء الأعضاء في آخر الخطوط
    const padRight = isNarrow ? 32 : 46; // أرقام المحور الرأسي
    const top = 18;
    const plotH = isNarrow ? 240 : 330;
    const bottom = top + plotH;
    const height = bottom + 36;

    const maxAll = Math.max.apply(null, series.reduce((acc, s) => acc.concat(s.values), [1]));
    const max = niceMax(maxAll * 1.1);

    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, width, height, role: 'presentation' });
    svg.style.fontFamily = FONT;
    svg.style.touchAction = 'manipulation';

    const defs = [];
    series.forEach((item, index) => {
      defs.push({ type: 'gradient', id: `fill-${options.id}-${index}`, color: item.color, from: 0.18 });
      defs.push({ type: 'arrow', id: `arrow-${options.id}-${index}`, color: item.color });
      defs.push({ type: 'arrow', id: `arrow-dim-${options.id}-${index}`, color: DIM });
    });
    defsFor(svg, defs);

    const plotLeft = padLeft;
    const plotRight = width - padRight;
    const step = dates.length > 1 ? (plotRight - plotLeft) / (dates.length - 1) : 0;
    const xAt = (index) => plotLeft + (dates.length - 1 - index) * step;
    const yAt = (value) => bottom - (Math.max(0, value) / max) * plotH;

    // خلفية: الضغط على أي مكان فاضي بيلغي الإبراز
    const bg = svgEl('rect', { x: 0, y: 0, width, height, fill: 'transparent' });
    bg.style.cursor = selectedId ? 'pointer' : 'default';
    bg.addEventListener('pointerdown', () => {
      if (selectedId && options.onSelect) options.onSelect(null);
    });
    svg.appendChild(bg);

    // شبكة وأرقام المحور الرأسي
    [0, 0.25, 0.5, 0.75, 1].forEach((ratio) => {
      const y = bottom - ratio * plotH;
      svg.appendChild(
        svgEl('line', {
          x1: plotLeft - 4,
          y1: y,
          x2: plotRight + 4,
          y2: y,
          stroke: ratio === 0 ? 'rgba(255,154,42,0.22)' : 'rgba(255,138,31,0.08)',
          'stroke-width': 1,
          'stroke-dasharray': ratio === 0 ? null : '3 6',
        })
      );
      if (ratio === 0.5 || ratio === 1) {
        svg.appendChild(
          text(nf.format(Math.round(max * ratio)), {
            x: plotRight + 10,
            y: y + 4,
            'text-anchor': 'start',
            'font-size': isNarrow ? 9.5 : 10.5,
            fill: 'rgba(162,144,127,0.9)',
            direction: 'ltr',
          })
        );
      }
    });

    // نرسم المختار آخر واحد عشان يطلع فوق
    const ordered = series
      .map((item, index) => ({ item, index }))
      .sort((a, b) => {
        const av = a.item.id === selectedId ? 1 : 0;
        const bv = b.item.id === selectedId ? 1 : 0;
        return av - bv;
      });

    const endLabels = [];

    ordered.forEach(({ item, index }) => {
      const isSelected = item.id === selectedId;
      const isDim = !!selectedId && !isSelected;
      const color = isDim ? DIM : item.color;
      const values = item.values;
      const points = dates.map((_, i) => ({ x: xAt(i), y: yAt(values[i] || 0) }));
      const line = smoothPath(points, 1);

      if (isSelected) {
        const areaD = `${line} L ${points[points.length - 1].x} ${bottom} L ${points[0].x} ${bottom} Z`;
        svg.appendChild(
          svgEl('path', { d: areaD, fill: `url(#fill-${options.id}-${index})`, stroke: 'none' })
        );
      }

      const path = svgEl('path', {
        d: line,
        fill: 'none',
        stroke: color,
        'stroke-width': isSelected ? (isNarrow ? 3.4 : 3.8) : isDim ? 1.6 : isNarrow ? 2.2 : 2.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-opacity': isDim ? 0.55 : 1,
        'marker-end': `url(#arrow-${isDim ? 'dim-' : ''}${options.id}-${index})`,
      });
      svg.appendChild(path);
      if (!isDim) animate(path);

      // نقاط
      points.forEach((point, i) => {
        const g = svgEl('g');
        g.appendChild(
          svgEl('circle', {
            cx: point.x,
            cy: point.y,
            r: isSelected ? (isNarrow ? 4 : 4.6) : isNarrow ? 2.9 : 3.3,
            fill: isDim ? '#160f0a' : '#0b0a0a',
            stroke: color,
            'stroke-width': isSelected ? 2.4 : 1.8,
            'stroke-opacity': isDim ? 0.5 : 1,
          })
        );
        const tip = svgEl('title');
        tip.textContent = `${item.name} · ${options.formatDate(dates[i])} · ${nf.format(values[i] || 0)} نقطة`;
        g.appendChild(tip);
        svg.appendChild(g);

        // الأرقام تظهر للخط المختار بس
        if (isSelected) {
          const belowFits = point.y + (isNarrow ? 15 : 17) < bottom - 2;
          const isLast = i === points.length - 1;
          svg.appendChild(
            text(nf.format(values[i] || 0), {
              x: point.x,
              y: isLast && belowFits ? point.y + (isNarrow ? 15 : 17) : point.y - (isNarrow ? 9 : 10),
              'text-anchor': 'middle',
              'font-size': isNarrow ? 10 : 11,
              'font-weight': '700',
              fill: '#fff3e0',
              direction: 'ltr',
            })
          );
        }
      });

      endLabels.push({
        id: item.id,
        name: item.name,
        color,
        dim: isDim,
        selected: isSelected,
        y: points[points.length - 1].y,
      });
    });

    // أسماء الأعضاء في آخر الخطوط، مع منع التراكب
    const gap = isNarrow ? 14 : 16;
    const labelY = endLabels
      .slice()
      .sort((a, b) => a.y - b.y)
      .map((label) => ({ label, y: label.y }));
    for (let i = 1; i < labelY.length; i += 1) {
      if (labelY[i].y - labelY[i - 1].y < gap) labelY[i].y = labelY[i - 1].y + gap;
    }
    const overflow = labelY.length ? labelY[labelY.length - 1].y - (bottom - 4) : 0;
    if (overflow > 0) labelY.forEach((entry) => { entry.y -= overflow; });

    labelY.forEach(({ label, y }) => {
      const node = text(label.name, {
        x: (padLeft - 12) / 2,
        y: Math.max(top + 10, y) + 4,
        'text-anchor': 'middle',
        'font-size': isNarrow ? 11.5 : 13,
        'font-weight': label.selected ? '800' : '700',
        fill: label.dim ? '#7a6a5c' : label.color,
        direction: 'rtl',
      });
      node.style.cursor = 'pointer';
      node.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
        if (options.onSelect) options.onSelect(label.id === selectedId ? null : label.id);
      });
      svg.appendChild(node);
    });

    // مساحات ضغط واسعة فوق كل خط
    series.forEach((item) => {
      const points = dates.map((_, i) => ({ x: xAt(i), y: yAt(item.values[i] || 0) }));
      const hit = svgEl('path', {
        d: smoothPath(points, 1),
        fill: 'none',
        stroke: 'rgba(0,0,0,0.001)',
        'stroke-width': 26,
        'stroke-linecap': 'round',
      });
      hit.style.cursor = 'pointer';
      hit.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
        if (options.onSelect) options.onSelect(item.id === selectedId ? null : item.id);
      });
      svg.appendChild(hit);
    });

    // تواريخ تحت المحور
    const minLabelGap = isNarrow ? 82 : 88;
    const stride = step >= 60 ? 1 : step > 0 ? Math.max(1, Math.ceil(minLabelGap / step)) : 1;
    dates.forEach((date, index) => {
      const isEdge = index === 0 || index === dates.length - 1;
      if (!isEdge && index % stride !== 0) return;
      svg.appendChild(
        svgEl('line', {
          x1: xAt(index),
          y1: bottom + 6,
          x2: xAt(index),
          y2: bottom + 11,
          stroke: 'rgba(255,154,42,0.28)',
          'stroke-width': 1,
        })
      );
      svg.appendChild(
        text(options.formatShortDate(date), {
          x: xAt(index),
          y: bottom + 24,
          'text-anchor': 'middle',
          'font-size': isNarrow ? 10 : 11,
          fill: '#a2907f',
          direction: 'rtl',
        })
      );
    });

    host.appendChild(svg);
  }

  window.KPICharts = { combined: renderCombined };
})();
