/* =========================================================
   charts.js — رسم واحد بسيط بالـ SVG، من غير أي مكتبات.
   «تراكمي»: خط درجات لكل عضو.
   «كل يوم»: عمود لكل يوم.
   الأحدث على الشمال، والأقدم على اليمين، زي اتجاه الصفحة.
   ========================================================= */

(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const nf = new Intl.NumberFormat('en-US');
  const LIGHT = () => document.documentElement.dataset.theme === 'light';
  const MUTED_DARK = 'rgba(148,138,130,0.95)';
  const GRID_DARK = 'rgba(255,255,255,0.07)';
  const MUTED_LIGHT = 'rgba(114,106,128,0.95)';
  const GRID_LIGHT = 'rgba(20,17,24,0.08)';

  function el(name, attrs) {
    const node = document.createElementNS(NS, name);
    if (attrs) {
      for (const key in attrs) {
        const value = attrs[key];
        if (value === null || value === undefined) continue;
        node.setAttribute(key, value);
      }
    }
    return node;
  }

  function label(content, attrs) {
    const node = el('text', attrs);
    node.textContent = content;
    return node;
  }

  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function niceStep(target) {
    if (!(target > 0)) return 1;
    const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
    const candidates = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (const c of candidates) if (c * magnitude >= target) return c * magnitude;
    return 10 * magnitude;
  }

  function clean(value) {
    return Math.abs(value) < 1e-9 ? 0 : Math.round(value * 100) / 100;
  }

  /* options: { dates, series:[{id,name,color,values}], mode, highlight, formatDate, height } */
  function render(host, options) {
    host.textContent = '';
    const MUTED = LIGHT() ? MUTED_LIGHT : MUTED_DARK;
    const GRID = LIGHT() ? GRID_LIGHT : GRID_DARK;
    const dates = options.dates || [];
    const series = (options.series || []).filter((s) => s.values && s.values.length);
    if (!dates.length || !series.length) return;

    const W = Math.max(280, host.clientWidth || 340);
    const H = options.height || 200;
    const padTop = 16;
    const padBottom = 26;
    const padLeft = 26;
    const padRight = 34;
    const plotW = W - padLeft - padRight;
    const plotH = H - padTop - padBottom;
    const n = dates.length;
    const mode = options.mode === 'daily' ? 'daily' : 'cumulative';
    const highlight = options.highlight || null;
    const formatDate = options.formatDate || ((iso) => iso.slice(5).replace('-', '/'));

    const x = (i) => (n === 1 ? padLeft + plotW / 2 : padLeft + (n - 1 - i) * (plotW / (n - 1)));

    /* ---- مدى المحور الرأسي، مربوط على مضاعفات الخطوة ---- */
    let dataMax = 0;
    let dataMin = 0;
    series.forEach((s) =>
      s.values.forEach((v) => {
        if (v > dataMax) dataMax = v;
        if (v < dataMin) dataMin = v;
      })
    );
    if (dataMax === dataMin) dataMax = dataMin + 1;
    const pad = (dataMax - dataMin) * 0.1 || 1;
    const lo0 = dataMin < 0 ? dataMin - pad : 0;
    const hi0 = dataMax + pad;
    const step = niceStep((hi0 - lo0) / 3);
    const lo = Math.floor(lo0 / step) * step;
    const hi = Math.ceil(hi0 / step) * step;
    const span = hi - lo || 1;
    const y = (v) => padTop + ((hi - v) / span) * plotH;

    const svg = el('svg', {
      viewBox: `0 0 ${W} ${H}`,
      width: '100%',
      height: String(H),
      preserveAspectRatio: 'none',
      'aria-hidden': 'true',
      focusable: 'false',
    });

    /* ---- شبكة ---- */
    for (let v = lo; v <= hi + 1e-9; v += step) {
      const gy = y(v);
      const zero = Math.abs(v) < 1e-9;
      svg.appendChild(
        el('line', {
          x1: padLeft,
          x2: padLeft + plotW,
          y1: gy,
          y2: gy,
          stroke: zero ? 'rgba(255,255,255,0.16)' : GRID,
          'stroke-width': zero ? 1.2 : 1,
          'stroke-dasharray': zero ? null : '2 6',
        })
      );
      svg.appendChild(
        label(nf.format(clean(v)), {
          x: W - padRight + 8,
          y: gy + 3.5,
          fill: MUTED,
          'font-size': '11',
          'font-weight': '500',
          'text-anchor': 'start',
          direction: 'ltr',
        })
      );
    }

    /* ---- محور أفقي ---- */
    const maxLabels = W < 360 ? 3 : 4;
    const picks = new Set();
    if (n <= maxLabels) {
      for (let i = 0; i < n; i += 1) picks.add(i);
    } else {
      for (let k = 0; k < maxLabels; k += 1) picks.add(Math.round((k * (n - 1)) / (maxLabels - 1)));
    }
    picks.forEach((i) => {
      const px = Math.min(Math.max(x(i), padLeft + 14), padLeft + plotW);
      svg.appendChild(
        label(formatDate(dates[i]), {
          x: px,
          y: H - 8,
          fill: MUTED,
          'font-size': '11',
          'font-weight': '500',
          'text-anchor': 'middle',
          direction: 'ltr',
        })
      );
    });

    /* ---- البيانات ---- */
    const plot = el('g');
    const zeroY = y(0);

    if (mode === 'cumulative') {
      series.forEach((s) => {
        const dim = highlight && highlight !== s.id;
        const pts = [];
        for (let i = 0; i < n; i += 1) pts.push([x(i), y(s.values[i])]);
        let d = '';
        if (options.smooth && n > 2) {
          d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
          for (let i = 0; i < pts.length - 1; i += 1) {
            const p0 = pts[i - 1] || pts[i];
            const p1 = pts[i];
            const p2 = pts[i + 1];
            const p3 = pts[i + 2] || p2;
            const c1x = p1[0] + (p2[0] - p0[0]) / 6;
            const c1y = p1[1] + (p2[1] - p0[1]) / 6;
            const c2x = p2[0] - (p3[0] - p1[0]) / 6;
            const c2y = p2[1] - (p3[1] - p1[1]) / 6;
            d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
          }
        } else {
          for (let i = 0; i < n; i += 1) {
            const px = x(i);
            const pv = y(s.values[i]);
            if (i === 0) d += `M ${px.toFixed(2)} ${pv.toFixed(2)}`;
            else d += ` L ${px.toFixed(2)} ${y(s.values[i - 1]).toFixed(2)} L ${px.toFixed(2)} ${pv.toFixed(2)}`;
          }
        }

        if (highlight === s.id) {
          plot.appendChild(
            el('path', {
              d,
              fill: 'none',
              stroke: s.color,
              'stroke-width': 11,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: 0.14,
            })
          );
        }

        const pathEl = el('path', {
          d,
          fill: 'none',
          stroke: s.color,
          'stroke-width': dim ? 2 : highlight === s.id ? (s.weight || 2) + 1.4 : (s.weight || 2.2),
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: dim ? 0.16 : 1,
        });
        plot.appendChild(pathEl);

        if (!reduceMotion && options.animate !== false && !dim) {
          try {
            const length = pathEl.getTotalLength();
            if (length) {
              pathEl.style.strokeDasharray = String(length);
              pathEl.style.strokeDashoffset = String(length);
              pathEl.style.transition = 'stroke-dashoffset 0.75s cubic-bezier(0.22, 0.61, 0.36, 1)';
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  pathEl.style.strokeDashoffset = '0';
                });
              });
            }
          } catch (err) {
            /* ignore */
          }
        }

        const ax = x(n - 1);
        const ay = y(s.values[n - 1]);
        if (s.bubble) {
          plot.appendChild(
            el('path', {
              d: `M ${(ax - 9).toFixed(2)} ${(ay - 4).toFixed(2)} L ${(ax - 2).toFixed(2)} ${ay.toFixed(2)} L ${(ax - 9).toFixed(2)} ${(ay + 4).toFixed(2)}`,
              fill: 'none',
              stroke: s.color,
              'stroke-width': 2,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: dim ? 0.16 : 0.9,
            })
          );
        } else {
          plot.appendChild(
            el('circle', {
              cx: ax,
              cy: ay,
              r: 3.2,
              fill: s.color,
              stroke: LIGHT() ? '#FFFFFF' : '#14100E',
              'stroke-width': 1.4,
              opacity: dim ? 0.16 : 1,
            })
          );
        }

        const showDots = (!highlight || highlight === s.id) && n <= 12;
        if (showDots) {
          for (let i = 0; i < n; i += 1) {
            const dot = el('circle', { cx: x(i), cy: y(s.values[i]), r: 3, fill: s.color, opacity: dim ? 0.16 : 1 });
            if (highlight === s.id) dot.setAttribute('class', 'dot-pop');
            plot.appendChild(dot);
          }
        }
      });

      const bubbleSeries = series.find((item) => item.bubble);
      if (bubbleSeries) {
        const s = bubbleSeries;
        const dimBubble = highlight && highlight !== s.id;
        if (s && s.values[n - 1] !== 0) {
          const v = s.values[n - 1];
          const text = options.bubbleFormat ? String(options.bubbleFormat(v)) : (v > 0 ? '+' : '') + nf.format(v);
          const lx = Math.min(Math.max(x(n - 1), padLeft + 20), padLeft + plotW - 6);
          const ly = Math.max(padTop + 14, y(v) - 14);
          const w = text.length * 8 + 18;
          plot.appendChild(
            el('rect', {
              x: lx - w / 2,
              y: ly - 11,
              width: w,
              height: 21,
              rx: 10.5,
              fill: s.color,
              opacity: dimBubble ? 0.3 : 1,
            })
          );
          plot.appendChild(
            label(text, {
              x: lx,
              y: ly + 4,
              fill: '#150C04',
              'font-size': '12.5',
              'font-weight': '800',
              'text-anchor': 'middle',
              direction: 'ltr',
              opacity: dimBubble ? 0.3 : 1,
            })
          );
        }
      }
    } else {
      const perDate = n === 1 ? plotW : plotW / (n - 1);
      const groupW = Math.min(perDate * 0.56, 34);
      const gap = 2;
      const barW = Math.max(5, (groupW - gap * (series.length - 1)) / series.length);
      const showValues = series.length === 1 && n <= 7;

      dates.forEach((_, i) => {
        const right = x(i) + groupW / 2;
        series.forEach((s, j) => {
          const v = s.values[i];
          const bx = right - (j + 1) * barW - j * gap;
          if (v) {
            const top = v >= 0 ? y(v) : zeroY;
            plot.appendChild(
              el('rect', {
                x: bx,
                y: top,
                width: barW,
                height: Math.max(2, Math.abs(y(v) - zeroY)),
                rx: Math.min(3, barW / 2),
                fill: s.color,
                class: reduceMotion ? null : v >= 0 ? 'bar-up' : 'bar-down',
                style: reduceMotion ? null : `animation-delay:${Math.min(i * 30, 300)}ms`,
              })
            );
          }
          if (showValues) {
            plot.appendChild(
              label((v > 0 ? '+' : '') + nf.format(v), {
                x: bx + barW / 2,
                y: v >= 0 ? y(v) - 6 : y(v) + 13,
                fill: v ? (v > 0 ? '#F7B928' : '#FF5C33') : MUTED,
                'font-size': '11',
                'font-weight': '700',
                'text-anchor': 'middle',
                direction: 'ltr',
              })
            );
          }
        });
      });
    }

    svg.appendChild(plot);
    host.appendChild(svg);
  }

  window.Charts = { render };
})();
