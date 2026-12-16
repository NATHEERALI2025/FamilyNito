'use strict';

globalThis.FamilyNitoHomeScreen = (() => {
  const seenKey = 'family-nito.home-screen.seen';
  const savedKey = 'family-nito.home-screen.saved';
  const browser = globalThis.navigator;
  const userAgent = browser?.userAgent || '';
  const hints = browser?.userAgentData;
  const isAppleMobile = /iPhone|iPad|iPod/.test(userAgent)
    || browser?.platform === 'MacIntel' && browser.maxTouchPoints > 1;
  const hasDesktopHint = /^(Windows|macOS|Linux|Chrome OS)$/i.test(hints?.platform || '');
  const phone = isAppleMobile || /Android/i.test(userAgent) || hints?.platform === 'Android'
    || hints?.mobile === true && !hasDesktopHint;
  const listeners = new Set();
  let saved = phone && stored(savedKey);
  let entered = false;
  let hint = false;
  let help = null;
  let deferredPrompt = null;
  let prompting = false;

  function stored(key) {
    try { return globalThis.localStorage?.getItem(key) === '1'; }
    catch { return false; }
  }

  function remember(key) {
    try { globalThis.localStorage?.setItem(key, '1'); }
    catch {}
  }

  function state() {
    return { saved, hint, help };
  }

  function notify() {
    for (const listener of listeners) listener(state());
  }

  function confirmSaved() {
    if (saved) return;
    saved = true;
    hint = false;
    help = null;
    deferredPrompt = null;
    remember(savedKey);
    notify();
  }

  function enter() {
    if (!phone || entered) return;
    entered = true;
    if (saved || stored(seenKey)) return;
    remember(seenKey);
    hint = true;
    notify();
  }

  function dismiss() {
    if (!hint && !help) return;
    hint = false;
    help = null;
    notify();
  }

  function showManualHelp() {
    if (saved) return;
    hint = false;
    help = isAppleMobile ? 'ios' : 'other';
    notify();
  }

  // ينتظر عرض التثبيت من المتصفح لثوانٍ قليلة قبل إظهار الخطوات اليدوية.
  function waitForPrompt(ms) {
    if (deferredPrompt || !ms || typeof setInterval !== 'function') return Promise.resolve(deferredPrompt);
    return new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (deferredPrompt || saved || Date.now() - started >= ms) {
          clearInterval(timer);
          resolve(deferredPrompt);
        }
      }, 150);
    });
  }

  async function save({ wait = 3000 } = {}) {
    if (!phone || saved || prompting) return;
    let installPrompt = deferredPrompt;
    if (!installPrompt) {
      // ضغطة المستخدم تبقى صالحة لثوانٍ؛ ننتظر قليلًا إن تأخر المتصفح في تجهيز التثبيت.
      prompting = true;
      installPrompt = await waitForPrompt(wait);
      prompting = false;
      if (saved) return;
    }
    if (!installPrompt) return showManualHelp();
    deferredPrompt = null;
    prompting = true;
    dismiss();
    try {
      const result = await installPrompt.prompt();
      const choice = result?.outcome ? result : await installPrompt.userChoice;
      if (choice?.outcome === 'accepted') confirmSaved();
    } catch {
      showManualHelp();
    } finally {
      prompting = false;
    }
  }

  if (phone) {
    // تسجيل عامل الخدمة مبكرًا شرط ليعرض Chrome زر التثبيت بضغطة واحدة.
    if (globalThis.isSecureContext && browser?.serviceWorker?.register) {
      browser.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }
    const standalone = globalThis.matchMedia?.('(display-mode: standalone)');
    if (standalone?.matches || browser?.standalone === true) confirmSaved();
    standalone?.addEventListener?.('change', ({ matches }) => {
      if (matches) confirmSaved();
    });
    globalThis.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      if (!saved) deferredPrompt = event;
    });
    globalThis.addEventListener('appinstalled', confirmSaved);
    globalThis.addEventListener('storage', ({ key, newValue }) => {
      if (key === savedKey && newValue === '1') confirmSaved();
    });
  }

  return {
    isPhone: () => phone,
    enter,
    state,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    save,
    dismiss,
  };
})();
