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
