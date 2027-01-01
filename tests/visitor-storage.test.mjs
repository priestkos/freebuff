import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const visitorSrc = readFileSync(join(root, 'visitor.js'), 'utf8');

test('visitor.js does not persist geolocation coordinates to localStorage', () => {
  assert.ok(!visitorSrc.includes('write(PKEY'), 'must not write place key with coordinates');
  assert.ok(!/setItem\(\s*PKEY/.test(visitorSrc), 'must not setItem place key');
  assert.match(visitorSrc, /memPlace/, 'session place variable expected');
  assert.match(visitorSrc, /removeItem\(PKEY\)/, 'legacy place key should be cleared');
});

function createAfterDark() {
  const store = new Map();
  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    key(i) { return [...store.keys()][i] ?? null; },
    get length() { return store.size; },
  };
  const context = {
    window: {},
    localStorage,
    matchMedia: () => ({ matches: false }),
    console,
    setTimeout,
    clearTimeout,
    JSON,
    Math,
    Date,
    navigator: { geolocation: null },
    document: { getElementById: () => null },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(visitorSrc, context);
  return { AfterDark: context.window.AfterDark, store };
}

test('setPlace keeps coordinates out of localStorage and caches sun times', () => {
  const { AfterDark, store } = createAfterDark();
  AfterDark.setPlace(40.7128, -74.006);
  assert.equal(AfterDark.place()?.lat, 40.7128);
  assert.equal(store.get('afterdark.place.v1'), undefined);

  const sunRaw = store.get('afterdark.sun.v1');
  assert.ok(sunRaw, 'sun cache should be written');
  const sun = JSON.parse(sunRaw);
  assert.ok(typeof sun.rise === 'number' && typeof sun.set === 'number');
  assert.ok(!('lat' in sun) && !('lon' in sun), 'sun cache must not contain coordinates');

  const st = AfterDark.sunTimes(new Date());
  assert.ok(st.real);
  assert.ok(st.rise > 0 && st.set > 0);
});

test('sunTimes uses cached values when memory place is cleared', () => {
  const { AfterDark, store } = createAfterDark();
  AfterDark.setPlace(51.5074, -0.1278);
  const dk = new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0') + '-' + String(new Date().getDate()).padStart(2, '0');
  const cached = JSON.parse(store.get('afterdark.sun.v1'));
  assert.equal(cached.day, dk);

  // Simulate fresh page load: new module instance without calling setPlace again.
  const reloaded = createAfterDark();
  reloaded.store.set('afterdark.sun.v1', store.get('afterdark.sun.v1'));
  assert.equal(reloaded.AfterDark.place(), null);
  const fromCache = reloaded.AfterDark.sunTimes(new Date());
  assert.equal(fromCache.rise, cached.rise);
  assert.equal(fromCache.set, cached.set);
  assert.equal(fromCache.real, cached.real);
});

test('write helper used for visitor prefs but never stores lat/lon keys', () => {
  const { AfterDark, store } = createAfterDark();
  AfterDark.visit('pond');
  assert.ok(store.has('afterdark.visitor.v1'));
  for (const v of store.values()) {
    const parsed = JSON.parse(v);
    assert.ok(!Object.prototype.hasOwnProperty.call(parsed, 'lat'), 'no lat in stored JSON');
    assert.ok(!Object.prototype.hasOwnProperty.call(parsed, 'lon'), 'no lon in stored JSON');
  }
  AfterDark.setPlace(48.8566, 2.3522);
  for (const [k, v] of store) {
    assert.notEqual(k, 'afterdark.place.v1');
    assert.ok(!/"lat"|"lon"|latitude|longitude/.test(v), `unexpected coords in ${k}: ${v}`);
  }
});