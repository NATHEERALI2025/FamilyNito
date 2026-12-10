'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, 'mobile-install.js'), 'utf8');
const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; HONOR) Mobile Safari/537.36' };

function start({ storage = new Map(), blocked = false, navigator = android, standalone = false, width = 390 } = {}) {
  const events = new Map();
  const mediaListeners = new Map();
  const page = vm.createContext({
    navigator,
    innerWidth: width,
    localStorage: {
      getItem(key) {
        if (blocked) throw new Error('Storage unavailable');
        return storage.get(key);
      },
      setItem(key, value) {
        if (blocked) throw new Error('Storage unavailable');
        storage.set(key, value);
      },
    },
    matchMedia(query) {
      assert.equal(query, '(display-mode: standalone)');
      return { matches: standalone, addEventListener: (name, listener) => mediaListeners.set(name, listener) };
    },
    addEventListener: (name, listener) => events.set(name, listener),
  });
  vm.runInContext(source, page);
  const controller = page.FamilyNitoHomeScreen;
  return {
    controller,
    snapshot: () => ({ ...controller.state() }),
    fire: (event, fields) => events.get(event)?.(fields),
    displayStandalone: () => mediaListeners.get('change')({ matches: true }),
  };
}

test('first mobile hint is offered once per origin and manual saving remains available after dismissal', async () => {
  const storage = new Map();
  const first = start({ storage });
  const changes = [];
  first.controller.onChange((state) => changes.push(state.hint));
  first.controller.enter();
  assert.deepEqual(first.snapshot(), { saved: false, hint: true, help: null });
  first.controller.enter();
  first.controller.dismiss();
  first.controller.enter();
  assert.deepEqual(changes, [true, false]);

  const repeated = start({ storage });
  repeated.controller.enter();
  assert.deepEqual(repeated.snapshot(), { saved: false, hint: false, help: null });
  await repeated.controller.save();
  assert.deepEqual(repeated.snapshot(), { saved: false, hint: false, help: 'other' });
  repeated.controller.dismiss();
  assert.equal(repeated.snapshot().saved, false);

  const anotherOrigin = start();
  anotherOrigin.controller.enter();
  assert.equal(anotherOrigin.snapshot().hint, true);
});

test('the native prompt runs on save and disappears only on confirmed acceptance', async () => {
  const storage = new Map();
  const page = start({ storage });
  let prevented = 0;
  let prompted = 0;
  page.controller.enter();
  page.fire('beforeinstallprompt', {
    preventDefault: () => { prevented++; },
    prompt: () => { prompted++; return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'dismissed' }),
  });
  assert.equal(prevented, 1);
  assert.equal(prompted, 0);
  const dismissal = page.controller.save();
  assert.equal(prompted, 1);
  await dismissal;
  assert.deepEqual(page.snapshot(), { saved: false, hint: false, help: null });
  await page.controller.save();
  assert.equal(page.snapshot().help, 'other');
  page.fire('beforeinstallprompt', {
    preventDefault() {},
    prompt: async () => ({ outcome: 'accepted' }),
  });
  await page.controller.save();
  assert.deepEqual(page.snapshot(), { saved: true, hint: false, help: null });
  assert.equal(start({ storage }).snapshot().saved, true);
});

test('iPad manual instructions remain until the browser reports saved, including across tabs', async () => {
  const storage = new Map();
  const page = start({
    storage,
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 5 },
  });
  page.controller.enter();
  await page.controller.save();
  assert.deepEqual(page.snapshot(), { saved: false, hint: false, help: 'ios' });
  assert.equal(start({ storage }).snapshot().saved, false);
  page.fire('appinstalled');
  assert.deepEqual(page.snapshot(), { saved: true, hint: false, help: null });
  const otherTab = start();
  otherTab.fire('storage', { key: 'family-nito.home-screen.saved', newValue: '1' });
  assert.equal(otherTab.snapshot().saved, true);
  assert.equal(start({ storage }).snapshot().saved, true);
});

test('standalone and legacy iOS shortcuts are recognized with storage blocked', async () => {
  assert.equal(start({ blocked: true, standalone: true }).snapshot().saved, true);
  assert.equal(start({ blocked: true, navigator: { userAgent: 'iPhone', standalone: true } }).snapshot().saved, true);
  const page = start({ blocked: true });
  page.controller.enter();
  page.controller.dismiss();
  page.controller.enter();
  assert.deepEqual(page.snapshot(), { saved: false, hint: false, help: null });
  page.displayStandalone();
  assert.deepEqual(page.snapshot(), { saved: true, hint: false, help: null });
});

test('narrow PC browsers do not offer saves, read mobile install state, or intercept install prompts', async () => {
  const storage = new Map([['family-nito.home-screen.saved', '1']]);
  const navigator = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    userAgentData: { mobile: true, platform: 'Windows' },
  };
  const desktop = start({ storage, navigator, standalone: true, width: 390 });
  assert.equal(desktop.controller.isPhone(), false);
  desktop.controller.enter();
  await desktop.controller.save();
  desktop.fire('beforeinstallprompt', { preventDefault: assert.fail });
  desktop.fire('appinstalled');
  assert.deepEqual(desktop.snapshot(), { saved: false, hint: false, help: null });
  assert.deepEqual([...storage], [['family-nito.home-screen.saved', '1']]);
});

test('mobile client hints recognize Android tablets and mobile browsers', () => {
  for (const navigator of [
    { userAgentData: { platform: 'Android', mobile: false } },
    { userAgentData: { mobile: true } },
  ]) {
    const page = start({ navigator, width: 925 });
    assert.equal(page.controller.isPhone(), true);
    page.controller.enter();
    assert.equal(page.snapshot().hint, true);
  }
});
