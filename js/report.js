/* =========================================================
   report.js — تقرير الأسبوع كصورة PNG جاهزة للمشاركة.
   الرسم بالكانفس على مقاس 1080 عرض، بخط الموقع نفسه (Readex Pro)،
   والنص العربي بيتكتب RTL عشان يتشكّل صح. الصور بتتقري من الـ API
   كـ blob عشان الكانفس يسمح برسمها (CORS).
   ========================================================= */

(function () {
  'use strict';

  const W = 1080;
  const H = 1350;
  const FONT = "'Readex Pro', system-ui, -apple-system, sans-serif";
  const INK = '#f6f1ec';
  const INK2 = '#d3cac2';
  const MUTED = '#948a82';
  const BRAND = '#ff8a1f';
  const GOLD = '#ffb259';
  const SURFACE = '#14100e';

  const nf = new Intl.NumberFormat('en-US');

  function arNoun(n, forms) {
    const abs = Math.abs(n);
    if (abs === 1) return forms[0];
    if (abs === 2) return forms[1];
    if (abs >= 3 && abs <= 10) return forms[2];
    return forms[3];
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  /* نص عربي: اتجاه rtl ومحاذاة من اليمين أو النص */
  function ar(ctx, str, x, y, opts) {
    const o = opts || {};
    ctx.save();
    ctx.direction = 'rtl';
    ctx.textAlign = o.align || 'right';
    ctx.textBaseline = o.baseline || 'alphabetic';
    ctx.font = `${o.weight || 500} ${o.size || 28}px ${FONT}`;
    ctx.fillStyle = o.color || INK;
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    ctx.fillText(String(str), x, y);
    ctx.restore();
  }

  /* أرقام أو نص لاتيني: اتجاه ltr عشان الترتيب يبان صح */
  function lat(ctx, str, x, y, opts) {
    const o = opts || {};
    ctx.save();
    ctx.direction = 'ltr';
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.baseline || 'alphabetic';
    ctx.font = `${o.weight || 600} ${o.size || 28}px ${FONT}`;
    ctx.fillStyle = o.color || INK;
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    ctx.fillText(String(str), x, y);
    ctx.restore();
  }

  async function ensureFonts() {
    if (!document.fonts) return;
    const sample = 'فريق سوني أبجد هوز 0123456789';
    try {
      await Promise.all([
        document.fonts.load(`400 40px ${FONT}`, sample),
        document.fonts.load(`500 40px ${FONT}`, sample),
        document.fonts.load(`600 40px ${FONT}`, sample),
        document.fonts.load(`700 40px ${FONT}`, sample),
      ]);
      await document.fonts.ready;
    } catch (err) {
      /* لو الخط مش متاح، بنكمل بخط النظام */
    }
  }

  async function fetchBitmap(url) {
    if (!url) return null;
    try {
      /* الصورة ممكن تكون اتخزنت قبل كده من <img> من غير هيدرز CORS،
         فبنطلبها بعنوان جديد عشان نجيب نسخة فيها الهيدرز وتترسم في الكانفس. */
      const bust = url.indexOf('?') === -1 ? '?' : '&';
      const res = await fetch(`${url}${bust}_r=${Date.now()}`, {
        mode: 'cors',
        credentials: 'omit',
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
      return await new Promise((resolve, reject) => {
        const img = new Image();
        const obj = URL.createObjectURL(blob);
        img.onload = () => {
          URL.revokeObjectURL(obj);
          resolve(img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(obj);
          reject(new Error('image'));
        };
        img.src = obj;
      });
    } catch (err) {
      return null;
    }
  }

  function drawAvatar(ctx, bitmap, cx, cy, r, member) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    if (bitmap) {
      ctx.save();
      ctx.clip();
      const side = Math.min(bitmap.width, bitmap.height);
      const sx = (bitmap.width - side) / 2;
      const sy = (bitmap.height - side) / 2;
      ctx.drawImage(bitmap, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();
    } else {
      const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      grad.addColorStop(0, member.color || BRAND);
      grad.addColorStop(1, GOLD);
      ctx.fillStyle = grad;
      ctx.fill();
      ar(ctx, String(member.initial || '?'), cx, cy + r * 0.34, {
        size: Math.round(r * 0.95),
        weight: 700,
        align: 'center',
        color: '#2a1403',
      });
    }
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * data: {
   *   monthName, weekRange, weekLabel,
   *   teamPoints, entryCount, topName,
   *   top: [{ name, points, initial, color, photo }]
   * }
   */
  async function build(data) {
    await ensureFonts();
    const photos = await Promise.all((data.top || []).map((m) => fetchBitmap(m.photo)));

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    /* ---------- الخلفية ---------- */
    ctx.fillStyle = '#0b0a0a';
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W * 0.92, -60, 0, W * 0.92, -60, 900);
    glow.addColorStop(0, 'rgba(255,138,31,0.20)');
    glow.addColorStop(0.55, 'rgba(255,138,31,0.05)');
    glow.addColorStop(1, 'rgba(255,138,31,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    const glow2 = ctx.createRadialGradient(W * 0.05, H + 120, 0, W * 0.05, H + 120, 700);
    glow2.addColorStop(0, 'rgba(247,185,40,0.08)');
    glow2.addColorStop(1, 'rgba(247,185,40,0)');
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);

    const M = 72;
    const RIGHT = W - M;
    const LEFT = M;

    /* ---------- الهيدر: الشعار + العنوان ---------- */
    const logoSize = 108;
    const logoX = RIGHT - logoSize;
    const logoY = 84;
    let logo = null;
    try {
      logo = await fetchBitmap(data.logoUrl);
    } catch (err) {
      logo = null;
    }
    if (logo) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(logo, logoX, logoY, logoSize, logoSize);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      ctx.fillStyle = BRAND;
      ctx.fill();
      ctx.restore();
    }

    const textRight = logoX - 32;
    ar(ctx, 'فريق سوني', textRight, logoY + 52, { size: 52, weight: 700 });
    ar(ctx, 'تقرير الأسبوع', textRight, logoY + 104, { size: 32, weight: 500, color: MUTED });

    /* ---------- الشهر والفترة ---------- */
    const metaY = logoY + logoSize + 74;
    ar(ctx, data.monthName, RIGHT, metaY, { size: 38, weight: 600, color: INK2 });
    lat(ctx, data.weekRange, LEFT, metaY, { size: 30, weight: 500, color: MUTED, align: 'left' });
    ar(ctx, data.weekLabel, RIGHT, metaY + 44, { size: 24, weight: 500, color: MUTED });

    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LEFT, metaY + 76);
    ctx.lineTo(RIGHT, metaY + 76);
    ctx.stroke();
    ctx.restore();

    /* ---------- أرقام الأسبوع ---------- */
    const statsY = metaY + 116;
    const gap = 24;
    const cardW = (RIGHT - LEFT - gap * 2) / 3;
    const cardH = 190;
    const stats = [
      { label: 'نقاط الفريق', value: nf.format(data.teamPoints), accent: true },
      { label: 'حركات', value: nf.format(data.entryCount) },
      { label: 'أعلى عضو', value: data.topName || '—', small: true },
    ];

    stats.forEach((s, i) => {
      const x = RIGHT - cardW - i * (cardW + gap);
      roundRect(ctx, x, statsY, cardW, cardH, 34);
      ctx.fillStyle = SURFACE;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ar(ctx, s.label, x + cardW - 30, statsY + 56, { size: 25, weight: 500, color: MUTED });
      const valueSize = s.small ? 34 : 62;
      const valueColor = s.accent ? BRAND : INK;
      const maxW = cardW - 60;
      ctx.save();
      ctx.font = `${700} ${valueSize}px ${FONT}`;
      let size = valueSize;
      while (size > 20 && ctx.measureText(String(s.value)).width > maxW) {
        size -= 2;
        ctx.font = `${700} ${size}px ${FONT}`;
      }
      ctx.restore();
      ar(ctx, s.value, x + cardW - 30, statsY + 140, { size, weight: 700, color: valueColor });
    });

    /* ---------- أعلى ثلاثة ---------- */
    const topY = statsY + cardH + 84;
    ar(ctx, 'أعلى ثلاثة', RIGHT, topY, { size: 34, weight: 700 });

    const rows = (data.top || []).slice(0, 3);
    const rowH = 158;
    const rowGap = 16;
    let y = topY + 34;

    if (!rows.length) {
      ar(ctx, 'مفيش حركات في الأسبوع ده', RIGHT, y + 70, { size: 30, weight: 500, color: MUTED });
    }

    rows.forEach((m, i) => {
      y += rowGap;
      roundRect(ctx, LEFT, y, RIGHT - LEFT, rowH, 36);
      ctx.fillStyle = i === 0 ? 'rgba(255,138,31,0.10)' : SURFACE;
      ctx.fill();
      ctx.strokeStyle = i === 0 ? 'rgba(255,138,31,0.28)' : 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const cy = y + rowH / 2;
      const avR = 52;
      const avCx = RIGHT - 40 - avR;
      drawAvatar(ctx, photos[i], avCx, cy, avR, m);

      /* رقم الترتيب على شمال الصورة */
      const badgeR = 22;
      const badgeCx = avCx - avR + 6;
      const badgeCy = cy + avR - 8;
      ctx.save();
      ctx.beginPath();
      ctx.arc(badgeCx, badgeCy, badgeR, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? BRAND : '#241c16';
      ctx.fill();
      ctx.restore();
      lat(ctx, String(i + 1), badgeCx, badgeCy + 9, {
        size: 26,
        weight: 700,
        align: 'center',
        color: i === 0 ? '#1a0d02' : INK2,
      });

      const nameX = avCx - avR - 32;
      ar(ctx, m.name, nameX, cy + 14, { size: 40, weight: 600 });

      /* النقاط على الشمال: الوحدة على الشمال والرقم على يمينها، زي العربي */
      const ptsColor = m.points > 0 ? GOLD : m.points < 0 ? '#ff6a4d' : MUTED;
      const ptsText = (m.points > 0 ? '+' : '') + nf.format(m.points);
      const unit = arNoun(m.points, ['نقطة', 'نقطتان', 'نقاط', 'نقطة']);
      ctx.save();
      ctx.font = `500 22px ${FONT}`;
      const unitW = ctx.measureText(unit).width;
      ctx.restore();
      ar(ctx, unit, LEFT + 44, cy + 18, { size: 22, weight: 500, color: MUTED, align: 'left' });
      lat(ctx, ptsText, LEFT + 44 + unitW + 14, cy + 18, { size: 48, weight: 700, color: ptsColor, align: 'left' });

      y += rowH;
    });

    /* ---------- الفوتر ---------- */
    const footY = H - 84;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LEFT, footY - 62);
    ctx.lineTo(RIGHT, footY - 62);
    ctx.stroke();
    ctx.restore();

    ar(ctx, 'فريق سوني · سوشيال ميديا', RIGHT, footY, { size: 26, weight: 500, color: MUTED });
    lat(ctx, 'soony', LEFT, footY, { size: 28, weight: 700, color: BRAND, align: 'left' });

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('مش قادر أجهّز الصورة.');
    return { blob, canvas, width: W, height: H };
  }

  window.WeeklyReport = { build };
})();
