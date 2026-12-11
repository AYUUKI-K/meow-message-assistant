import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(process.env.MEOW_BUILD_TOOLS
  ? join(resolve(process.env.MEOW_BUILD_TOOLS), 'package.json') : import.meta.url);
const { build } = require('esbuild');
async function source(name) {
  const result = await build({ entryPoints: [fileURLToPath(new URL(`../${name}.ts`, import.meta.url))], bundle: true, format: 'esm', platform: 'node', write: false });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
const { contentTop, scrollMessageToTop } = await source('positioning');
const { createMessageTopReturn } = await source('message-top');
const { createGenerationReturn } = await source('generation-return');
const { createScrollDiagnostics, scrollGeometry } = await source('scroll-diagnostics');
const { createAutoReader } = await source('auto-reader');
const { createBookmarks, bookmarkSignature } = await source('bookmarks');
const { createMessageAccess } = await source('message-access');
const { loadAvailableRelease } = await source('release-resolver');

function autoScrollFixture(onEnd = async () => false) {
  const frames = new Map();
  let sequence = 0;
  const page = {
    document: { hidden: false },
    localStorage: { getItem: () => '16', setItem() {} },
    requestAnimationFrame(callback) { frames.set(++sequence, callback); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  const element = {
    isConnected: true, scrollTop: 0, scrollHeight: 200, clientHeight: 100,
    scrollTo({ top, behavior }) {
      assert.equal(behavior, 'instant');
      this.scrollTop = Math.round(top);
    },
  };
  const animation = { currentTime: 2, pause() {}, cancel() { this.currentTime = 2; } };
  let target = element;
  const auto = createAutoReader({ page, target: () => target, surface: () => ({ animate: () => animation }), onEnd, onChange() {} });
  return {
    auto, element, frames,
    visualTop: () => element.scrollTop - (animation.currentTime - 2),
    setTarget: value => { target = value; },
    step(time) {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(time);
    },
  };
}

test('slow auto-reading keeps its visual progress across rounded native scroll positions', () => {
  const f = autoScrollFixture();
  f.auto.start();
  for (let time = 0; time <= 120; time += 10) {
    f.step(time);
    assert.ok(Math.abs(f.visualTop() - .016 * time) < .001);
  }
  f.auto.pause();
  assert.equal(f.visualTop(), f.element.scrollTop);
  assert.equal(f.frames.size, 0);
});

test('loading and delayed content do not advance an unread floor', async () => {
  let advances = 0;
  const f = autoScrollFixture(async () => { advances++; return false; });
  f.setTarget(undefined);
  f.auto.start();
  f.step(0);
  f.step(300);
  f.element.scrollHeight = 100;
  f.setTarget(f.element);
  f.step(320);
  f.step(480);
  f.element.scrollHeight = 200;
  f.step(550);
  assert.equal(advances, 0);
  assert.ok(f.visualTop() > 0);
  f.auto.pause();
});

test('pausing cancels the pending continuation and an old continuation cannot resume scrolling', async () => {
  let signal, finish;
  const f = autoScrollFixture(abortSignal => {
    signal = abortSignal;
    return new Promise(resolve => { finish = resolve; });
  });
  f.element.scrollTop = 100;
  f.auto.start();
  f.step(0);
  f.step(230);
  assert.ok(signal && !signal.aborted);
  f.auto.pause();
  assert.equal(signal.aborted, true);
  finish(true);
  await Promise.resolve();
  assert.equal(f.frames.size, 0);
});
function clock(base = {}) {
  let now = 0, next = 0;
  const timers = new Map(), listeners = new Map();
  const page = {
    ...base,
    setTimeout(fn, delay) { const id = ++next; timers.set(id, { fn, time: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
  };
  return {
    page, timers, listeners,
    input(name, event = {}) { for (const fn of listeners.get(name) ?? []) fn(event); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const entry = [...timers].filter(([, value]) => value.time <= end).sort((a, b) => a[1].time - b[1].time)[0];
        if (!entry) break;
        const [id, value] = entry; timers.delete(id); now = value.time; value.fn();
      }
      now = end;
    },
  };
}
function layout({ scale = 1, top = 4200, height = 48000, scroll = top + height - 600 } = {}) {
  const calls = [];
  const chat = {
    isConnected: true, clientTop: 2, offsetHeight: 604, clientHeight: 600,
    scrollHeight: top + height, scrollTop: scroll,
    contains: node => node === message,
    getBoundingClientRect: () => ({ top: 30, height: 604 * scale }),
    scrollTo(options) { calls.push(options); this.scrollTop = Math.max(0, Math.min(options.top, this.scrollHeight - this.clientHeight)); },
  };
  const message = {
    isConnected: true,
    getClientRects: () => [message.getBoundingClientRect()],
    getBoundingClientRect: () => ({ top: 30 + (chat.clientTop + top - chat.scrollTop) * scale, height: height * scale }),
  };
  let stopped = 0;
  const page = { jQuery: () => ({ stop: () => stopped++ }), matchMedia: () => ({ matches: false }) };
  return { chat, message, page, calls, setTop: value => { top = value; chat.scrollHeight = top + height; }, stopped: () => stopped };
}
for (const scale of [1, 1.25, 2, 0.8]) {
  test(`long-message top uses scroll coordinates at scale ${scale}`, () => {
    const f = layout({ scale });
    assert.ok(Math.abs(contentTop(f.chat, f.message) - 4200) < 1);
    assert.equal(scrollMessageToTop(f.page, f.chat, f.message), true);
    assert.ok(Math.abs(f.chat.scrollTop - 4200) < 1);
  });
}
test('completed output returns immediately instead of racing a long smooth scroll', () => {
  const f = layout();
  scrollMessageToTop(f.page, f.chat, f.message);
  assert.equal(f.calls[0].behavior, 'instant');
  assert.equal(f.stopped(), 1);
});
test('short final message clamps to the available scroll range', () => {
  const f = layout({ top: 4200, height: 200, scroll: 0 });
  scrollMessageToTop(f.page, f.chat, f.message);
  assert.equal(f.chat.scrollTop, 3800);
});
test('floor bottom and top share scaled layout coordinates', () => {
  const { chat, message } = layout({ scale: 1.25, top: 4200, height: 900 });
  assert.equal(contentTop(chat, message, true), 4500);
});

test('late render revives only the pending floor after polling is exhausted', () => {
  const c = clock();
  let ready = false;
  const shown = [];
  const generation = createGenerationReturn({ page: c.page, identity: () => 'a', enabled: () => true,
    output: id => ({ id: id ?? 12, text: 'output', swipe: 0 }),
    returnTo: id => { if (!ready) return false; shown.push(id); return true; },
  });
  generation.start();
  generation.received(12);
  generation.complete();
  c.advance(650);
  ready = true;
  generation.rendered(11);
  c.advance(100);
  assert.deepEqual(shown, []);
  generation.rendered(12);
  c.advance(100);
  assert.deepEqual(shown, [12]);
  generation.start();
  generation.received(12);
  generation.interrupt();
  generation.rendered(12);
  c.advance(500);
  assert.deepEqual(shown, [12]);
});

test('bookmarks follow the original message after reindexing and stay detached after deletion', () => {
  const stored = new Map();
  let chat = ['first', 'saved', 'last'].map(mes => ({ mes, name: 'fixture' }));
  const make = () => createBookmarks(
    () => ({ getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) }),
    floor => chat[floor] ? { signature: bookmarkSignature(chat[floor]), reference: chat[floor] } : null,
    () => chat.map((_, floor) => floor),
  );
  let bookmarks = make();
  bookmarks.load('chat');
  bookmarks.toggle(1, 'note');
  chat.shift();
  bookmarks.reconcile();
  assert.equal(bookmarks.title(0), 'note');
  assert.equal(bookmarks.has(1), false);
  chat = chat.map(message => ({ ...message }));
  bookmarks = make();
  bookmarks.load('chat');
  assert.equal(bookmarks.title(0), 'note');
  chat.shift();
  bookmarks.reconcile();
  chat.push({ mes: 'saved', name: 'fixture' });
  bookmarks = make();
  bookmarks.load('chat');
  assert.equal(bookmarks.list()[0].entry.title, 'note');
  assert.equal(bookmarks.list()[0].linked, false);
});

test('legacy bookmarks require confirmation of the candidate and keep the original record', () => {
  const legacy = 'meow-message-bookmarks-v1:chat';
  const stored = new Map([[legacy, '{"1":"old title"}']]);
  const ref = { mes: 'current', name: 'fixture' };
  const signature = bookmarkSignature(ref);
  const bookmarks = createBookmarks(
    () => ({ getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) }),
    floor => floor === 1 ? { reference: ref, signature } : null,
    () => [1],
  );
  bookmarks.load('chat');
  assert.equal(bookmarks.has(1), false);
  assert.equal(bookmarks.relink(0, 'outdated'), false);
  assert.equal(bookmarks.relink(0, signature), true);
  assert.equal(bookmarks.title(1), 'old title');
  assert.equal(stored.get(legacy), '{"1":"old title"}');
});

test('message access excludes narrator and hidden/system floors from the latest assistant output', () => {
  const chat = [{mes:'reply'}, {mes:'narrative',extra:{type:'narrator'}}, {mes:'hidden',is_system:true}, {mes:'user',is_user:true}];
  const access = createMessageAccess({ page: {}, context: () => ({chat}), lastId: () => chat.length - 1 });
  assert.equal(access.nearestAssistant(), 0);
  assert.deepEqual(access.list().map(row => row.role), ['助手', '系统', '系统', '用户']);
  access.readMessage(3);
  chat.pop();
  assert.throws(() => access.readMessage(3), /无法读取/);
});

test('release resolver falls back to the mirror manifest when both CDNs lack the new runtime', async () => {
  const newFile = 'meow-1111111111111111.js', oldFile = 'meow-2222222222222222.js';
  const primary = 'https://cdn.example/', mirror = 'https://mirror.example/';
  const loaded = [];
  await loadAvailableRelease({
    manifestUrls: ['https://raw.example/latest.json', mirror + 'latest.json'],
    assetBases: [primary, mirror],
    fetcher: async url => {
      if (url.includes('latest.json')) return Response.json({ version: '2.9', file: url.startsWith(mirror) ? oldFile : newFile });
      if (url.endsWith(newFile)) return new Response('', { status: 404 });
      return new Response('/* runtime */', { headers: { 'Content-Type': 'application/javascript; charset=utf-8' } });
    },
    load: async url => loaded.push(url),
  });
  assert.deepEqual(loaded, [mirror + oldFile]);
});
test('late regex layout is corrected for the same floor with bounded work', () => {
  const f = layout({ scale: 1.25 }), c = clock(f.page);
  const anchor = createMessageTopReturn(c.page);
  assert.equal(anchor.align(f.chat, f.message, () => true), true);
  f.setTop(1600);
  c.advance(120);
  assert.equal(f.chat.scrollTop, 1600);
  c.advance(1500);
  assert.equal(f.calls.length, 2, 'stable layout does not trigger repeated scrolling');
  assert.equal(c.timers.size, 0);
  f.setTop(800);
  c.advance(10000);
  assert.equal(f.chat.scrollTop, 1600, 'no persistent position lock');
  anchor.destroy();
  assert.ok([...c.listeners.values()].every(list => !list.size));
});
for (const [name, event] of [['wheel', {}], ['touchstart', {}], ['pointerdown', {}], ['keydown', { key: 'PageUp' }]]) {
  test(`${name} lets the user take control without later jumps`, () => {
    const f = layout(), c = clock(f.page), anchor = createMessageTopReturn(c.page);
    anchor.align(f.chat, f.message, () => true);
    c.input(name, event);
    f.chat.scrollTop = 600;
    c.advance(2000);
    assert.equal(f.chat.scrollTop, 600);
    anchor.destroy();
  });
}
for (const reason of ['disabled', 'detached', 'cancelled']) {
  test(`${reason} cancels pending alignment`, () => {
    const f = layout(), c = clock(f.page), anchor = createMessageTopReturn(c.page);
    let valid = true;
    anchor.align(f.chat, f.message, () => valid);
    if (reason === 'disabled') valid = false;
    else if (reason === 'detached') f.message.isConnected = false;
    else anchor.cancel();
    f.chat.scrollTop = 1000;
    c.advance(2000);
    assert.equal(f.chat.scrollTop, 1000);
    assert.equal(c.timers.size, 0);
    anchor.destroy();
  });
}
test('receipt index wins over latest visible/ended floor and duplicate events do not repeat return', () => {
  const c = clock(), calls = [];
  const messages = new Map([[112, { id: 112, text: 'new output'.repeat(10000), swipe: 0 }], [116, { id: 116, text: 'later', swipe: 0 }]]);
  const g = createGenerationReturn({ page: c.page, identity: () => 'chat', enabled: () => true,
    output: id => messages.get(id ?? 116), returnTo: id => { calls.push(id); return true; } });
  g.start(); g.received(112); g.complete(); g.rendered(112); c.advance(100);
  assert.deepEqual(calls, [112]);
  g.received(112); c.advance(100);
  assert.deepEqual(calls, [112]);
});
test('generation restart, stop and chat switch cancel post-render correction', () => {
  const c = clock(); let cancelled = 0, identity = 'a';
  const calls = [];
  const g = createGenerationReturn({ page: c.page, identity: () => identity, enabled: () => true,
    output: id => ({ id: id ?? 112, text: 'output', swipe: 0 }),
    returnTo: id => { calls.push(id); return true; }, cancelReturn: () => cancelled++ });
  g.start(); g.received(112); g.stop(); c.advance(1000);
  assert.deepEqual(calls, []);
  g.start(); g.received(112); identity = 'b'; g.cancel(); c.advance(1000);
  assert.deepEqual(calls, []);
  assert.equal(cancelled, 4);
});
test('geometry diagnostics do not access chat text, page URLs, cookies or storage', () => {
  const f = layout({ scale: 1.25 });
  f.message.getAttribute = key => key === 'mesid' ? '112' : null;
  f.chat.querySelector = () => f.message;
  const style = { transform: 'matrix(1.25, 0, 0, 1.25, 0, 0)', overflowY: 'auto', flexDirection: 'column',
    getPropertyValue: key => key === 'zoom' ? '1.25' : 'auto' };
  const page = { ...f.page, innerWidth: 390, innerHeight: 280,
    visualViewport: { width: 320, height: 230, offsetTop: 20, scale: 1.2 },
    document: { scrollingElement: f.chat }, getComputedStyle: () => style };
  for (const [object, key] of [[f.message, 'textContent'], [page, 'location'], [page, 'localStorage'], [page.document, 'cookie']])
    Object.defineProperty(object, key, { get() { throw new Error(`private data accessed: ${key}`); } });
  const result = scrollGeometry(page, f.chat, f.message);
  assert.equal(result.targetDomId, 112);
  assert.equal(result.lastRenderedId, 112);
  assert.equal(result.viewport.visualHeight, 230);
  assert.equal(result.chat.height, 755);
  assert.doesNotMatch(JSON.stringify(result), /textContent|location|cookie|localStorage/);
});
test('diagnostic buffer is bounded and remeasures the last target when copied later', () => {
  let time = 0;
  const diagnostics = createScrollDiagnostics(id => ({ target: id ?? null, height: time }), () => time);
  for (let i = 0; i < 40; i++) { time++; diagnostics.record('sample', 112); }
  time = 5000;
  const report = JSON.parse(diagnostics.report());
  assert.equal(report.events.length, 18);
  assert.equal(report.current.target, 112);
  assert.equal(report.current.height, 5000);
  diagnostics.reset();
  assert.equal(JSON.parse(diagnostics.report()).events.length, 0);
  assert.equal(JSON.parse(diagnostics.report()).current.target, null);
});
test('unavailable diagnostic geometry never interrupts the script', () => {
  const diagnostics = createScrollDiagnostics(() => { throw new Error('detached'); });
  assert.doesNotThrow(() => diagnostics.record('sample', 112));
  assert.equal(JSON.parse(diagnostics.report()).current.unavailable, true);
});
