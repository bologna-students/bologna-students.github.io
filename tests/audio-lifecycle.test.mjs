import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Test-only instrumentation: surface manifest/mount errors instead of the
// production silent catch, so harness mistakes are reported clearly.
const source = readFileSync(new URL('../assets/js/christmas-bgm.js', import.meta.url), 'utf8')
  .replace('.catch(function () {});', '.catch(function (e) { window.__mountError = e && (e.stack || e.message || String(e)); });');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let nextTabId = 0;

function createHub() {
  const channels = new Set();
  return {
    get channels() { return channels; },
    add(channel) { channels.add(channel); },
    remove(channel) { channels.delete(channel); },
    send(from, data) {
      for (const channel of channels) {
        if (channel === from) continue;
        setTimeout(() => channel.handlers.forEach(fn => fn({ data })), 0);
      }
    }
  };
}

function fakeAudio(options) {
  const handlers = {};
  return {
    preload: '', loop: false, playsInline: false, src: '', volume: 0.25, muted: false,
    paused: true, currentTime: 0, duration: NaN, readyState: 0, error: null,
    attrs: {},
    setAttribute(key, value) { this.attrs[key] = value; },
    addEventListener(type, fn) { (handlers[type] ||= []).push(fn); },
    play() {
      if (options.playFails) return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
      this.paused = false;
      (handlers.play || []).forEach(fn => fn());
      return Promise.resolve();
    },
    pause() { this.paused = true; (handlers.pause || []).forEach(fn => fn()); },
    load() {}
  };
}

async function loadBgm(options = {}) {
  const hub = options.hub || createHub();
  const audio = fakeAudio(options);
  const controls = new Map();
  function el(name) {
    if (controls.has(name)) return controls.get(name);
    const handlers = {};
    const node = {
      name, textContent: '', value: '', hidden: false, disabled: false, attrs: {},
      handlers,
      setAttribute(key, value) { this.attrs[key] = value; },
      getAttribute(key) { return this.attrs[key]; },
      removeAttribute(key) { delete this.attrs[key]; },
      addEventListener(type, fn) { (handlers[type] ||= []).push(fn); },
      dispatch(type, event = {}) { (handlers[type] || []).forEach(fn => fn(event)); },
      querySelector: selector => el(selector),
      style: { setProperty() {} },
      classList: { add() {}, remove() {}, toggle() {} }
    };
    controls.set(name, node);
    return node;
  }
  const docHandlers = {};
  const winHandlers = {};
  const store = new Map();
  if (options.saved) store.set('bologna-christmas-bgm:v1', JSON.stringify(options.saved));
  const intervals = new Set();
  const timeouts = new Set();
  const storage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  class FakeChannel {
    constructor(name) { this.name = name; this.handlers = []; hub.add(this); }
    addEventListener(type, fn) { if (type === 'message') this.handlers.push(fn); }
    postMessage(data) { hub.send(this, data); }
    close() { hub.remove(this); }
  }
  const sandbox = {
    location: { search: '', origin: 'https://example.test', href: 'https://example.test/' },
    document: {
      body: { appendChild() {} },
      activeElement: null,
      visibilityState: options.visible === false ? 'hidden' : 'visible',
      getElementById: () => null,
      createElement: tag => (tag === 'audio' ? audio : el(`created:${tag}`)),
      addEventListener(type, fn) { (docHandlers[type] ||= []).push(fn); }
    },
    sessionStorage: storage,
    crypto: { randomUUID: () => `tab-${++nextTabId}` },
    URL, URLSearchParams, Promise, Math, Number, JSON, Date,
    BroadcastChannel: FakeChannel,
    fetch: async () => ({ ok: true, json: async () => ({ enabled: true, tracks: [{ id: 't1', title: 'Test', src: '/assets/audio/christmas-2026/t1.mp3' }] }) }),
    setInterval(fn, ms) { const handle = setInterval(fn, ms); intervals.add(handle); return handle; },
    clearInterval(handle) { clearInterval(handle); intervals.delete(handle); },
    setTimeout(fn, ms) { const handle = setTimeout(() => { timeouts.delete(handle); fn(); }, ms); timeouts.add(handle); return handle; },
    clearTimeout(handle) { clearTimeout(handle); timeouts.delete(handle); },
    addEventListener(type, fn) { (winHandlers[type] ||= []).push(fn); }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (options.nativeEnabled !== undefined) sandbox.__uniboSwitchNativeAudioEnabled = options.nativeEnabled;
  if (options.nativeAudible !== undefined) sandbox.__uniboSwitchNativeAudioAudible = options.nativeAudible;

  vm.runInNewContext(source, sandbox, { filename: 'christmas-bgm.js' });
  await sleep(20); // let the manifest promise chain mount the controller
  if (!sandbox.BolognaChristmasBgm) throw new Error(sandbox.__mountError || 'BGM controller did not mount');
  return {
    sandbox, audio,
    get: selector => controls.get(selector),
    state: () => sandbox.BolognaChristmasBgm.getState(),
    close() {
      intervals.forEach(handle => clearInterval(handle));
      timeouts.forEach(handle => clearTimeout(handle));
      for (const channel of [...hub.channels]) if (channel.name === 'bologna-christmas-bgm:v1') hub.remove(channel);
    }
  };
}

test('native sound enabled before tracks.json loads keeps BGM suspended', async () => {
  const tab = await loadBgm({ nativeEnabled: true, nativeAudible: true });
  try {
    const state = tab.state();
    assert.ok(state.suspensions.includes('switch-native'));
    assert.equal(state.playing, false);
  } finally { tab.close(); }
});

test('native sound becoming inaudible releases the lock and restores BGM', async () => {
  const tab = await loadBgm({ nativeEnabled: true, nativeAudible: true });
  try {
    tab.sandbox.BolognaChristmasBgm.setNativeAudio(false);
    await sleep(340);
    const state = tab.state();
    assert.equal(state.suspensions.length, 0);
    assert.equal(state.wantsPlay, true);
    assert.equal(state.playing, true);
  } finally { tab.close(); }
});

test('background tab does not autoplay and shows saved restore progress before metadata', async () => {
  const saved = { version: 1, trackId: 't1', currentTime: 42, volume: 0.25, muted: false, playing: true };
  const tab = await loadBgm({ visible: false, saved });
  try {
    await sleep(340);
    assert.equal(tab.state().playing, false, 'background tab must not take the airwaves');
    assert.equal(tab.state().pendingRestore, 42);
    assert.equal(tab.get('[data-time]').textContent, '0:42 / --:--');
  } finally { tab.close(); }
});

test('a restored tab yields to a peer whose claim arrived during the probe', async () => {
  const hub = createHub();
  const first = await loadBgm({ hub });
  try {
    await sleep(340);
    assert.equal(first.state().playing, true);
    const second = await loadBgm({ hub });
    try {
      await sleep(340);
      assert.equal(second.state().playing, false);
      assert.equal(second.state().peerBlocked, true);
      assert.equal(first.state().playing, true);
    } finally { second.close(); }
  } finally { first.close(); }
});

test('multiple suspension reasons are released independently', async () => {
  const hub = createHub();
  const saved = { version: 1, trackId: 't1', currentTime: 0, volume: 0.25, muted: false, playing: false };
  const first = await loadBgm({ hub, saved });
  const second = await loadBgm({ hub, saved });
  try {
    first.sandbox.BolognaChristmasBgm.suspend('alpha');
    first.sandbox.BolognaChristmasBgm.suspend('beta');
    await sleep(20);
    let remote = second.state().remoteSuspensions;
    assert.ok(remote.some(key => key.endsWith(':alpha')));
    assert.ok(remote.some(key => key.endsWith(':beta')));
    first.sandbox.BolognaChristmasBgm.resume('alpha');
    await sleep(20);
    remote = second.state().remoteSuspensions;
    assert.ok(!remote.some(key => key.endsWith(':alpha')));
    assert.ok(remote.some(key => key.endsWith(':beta')));
  } finally { first.close(); second.close(); }
});

test('a failed takeover releases its claim and lets the healthy tab resume', async () => {
  const hub = createHub();
  const first = await loadBgm({ hub });
  try {
    await sleep(340);
    assert.equal(first.state().playing, true);
    const failing = await loadBgm({ hub, playFails: true });
    try {
      failing.get('[data-play]').dispatch('click'); // explicit user gesture
      await sleep(340);
      assert.equal(failing.state().playing, false);
      assert.equal(first.state().playing, true, 'healthy peer must resume after release');
    } finally { failing.close(); }
  } finally { first.close(); }
});
