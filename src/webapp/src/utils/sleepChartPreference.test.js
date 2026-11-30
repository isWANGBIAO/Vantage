import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createSleepChartPreference } from './sleepChartPreference.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((okay, fail) => { resolve = okay; reject = fail; });
  return { promise, resolve, reject };
}

test('active choices survive a stale initial read even if the transport ignores abort', async () => {
  const oldRead = deferred();
  const states = [];
  let signal;
  const writes = [];
  const preference = createSleepChartPreference({
    loadMode: (request) => { signal = request.signal; return oldRead.promise; },
    saveMode: async (mode) => { writes.push(mode); return mode; },
    onState: (state) => states.push(state),
  });
  const loaded = preference.load();
  assert.equal(states.at(-1).phase, 'loading');
  preference.select('monthly');
  assert.equal(signal.aborted, true);
  assert.deepEqual(states.at(-1), { mode: 'monthly', phase: 'saving', failure: null });
  oldRead.resolve('rolling');
  await loaded;
  assert.deepEqual(writes, ['monthly']);
  assert.deepEqual(states.at(-1), { mode: 'monthly', phase: 'saved', failure: null });
});

test('failed settings reads do not prevent selecting and saving a mode', async () => {
  const states = [];
  const preference = createSleepChartPreference({
    loadMode: async () => { throw Error('backend offline'); },
    saveMode: async (mode) => mode,
    onState: (state) => states.push(state),
  });
  await preference.load();
  assert.deepEqual(states.at(-1), { mode: 'segments', phase: 'unsaved', failure: 'load' });
  preference.select('monthly');
  await nextTurn();
  assert.deepEqual(states.at(-1), { mode: 'monthly', phase: 'saved', failure: null });
});

test('clicking the default while the saved preference is still loading counts as a choice', async () => {
  const oldRead = deferred();
  const states = [];
  const preference = createSleepChartPreference({
    loadMode: () => oldRead.promise,
    saveMode: async (mode) => mode,
    onState: (state) => states.push(state),
  });
  const loaded = preference.load();
  preference.select('segments');
  assert.equal(states.at(-1).phase, 'saving');
  oldRead.resolve('rolling');
  await loaded;
  assert.deepEqual(states.at(-1), { mode: 'segments', phase: 'saved', failure: null });
});

test('only one save is in flight, and further clicks display immediately and persist the latest one', async () => {
  const firstWrite = deferred();
  const writes = [];
  const states = [];
  const preference = createSleepChartPreference({
    loadMode: async () => 'segments',
    saveMode: (mode) => {
      writes.push(mode);
      return writes.length === 1 ? firstWrite.promise : Promise.resolve(mode);
    },
    onState: (state) => states.push(state),
  });
  await preference.load();
  preference.select('monthly');
  preference.select('total');
  preference.select('rolling');
  assert.deepEqual(writes, ['monthly']);
  assert.deepEqual(states.at(-1), { mode: 'rolling', phase: 'saving', failure: null });
  firstWrite.resolve('monthly');
  await nextTurn();
  assert.deepEqual(writes, ['monthly', 'rolling']);
  assert.deepEqual(states.at(-1), { mode: 'rolling', phase: 'saved', failure: null });
});

test('a failed or unconfirmed save leaves the selected mode visible and can be retried', async () => {
  const writes = [];
  const states = [];
  const preference = createSleepChartPreference({
    loadMode: async () => 'segments',
    saveMode: async (mode) => {
      writes.push(mode);
      return writes.length === 1 ? 'segments' : mode;
    },
    onState: (state) => states.push(state),
  });
  await preference.load();
  preference.select('monthly');
  await nextTurn();
  assert.deepEqual(states.at(-1), { mode: 'monthly', phase: 'unsaved', failure: 'save' });
  preference.retrySave();
  await nextTurn();
  assert.deepEqual(writes, ['monthly', 'monthly']);
  assert.deepEqual(states.at(-1), { mode: 'monthly', phase: 'saved', failure: null });
});
