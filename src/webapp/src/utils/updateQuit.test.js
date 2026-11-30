import test from 'node:test';
import assert from 'node:assert/strict';
import updateQuit from './updateQuit.cjs';
const { isUpdateQuitRelay, isUpdateQuitRequest, relayUpdateQuit } = updateQuit;

test('only packaged Windows can relay or accept an explicit installer quit', () => {
  const args = { platform: 'win32', isPackaged: true, argv: ['Vantage.exe', '--quit-for-update'] };
  assert.equal(isUpdateQuitRelay(args), true);
  assert.equal(isUpdateQuitRelay({ ...args, platform: 'darwin' }), false);
  assert.equal(isUpdateQuitRelay({ ...args, isPackaged: false }), false);
  assert.equal(isUpdateQuitRelay({ ...args, argv: ['Vantage.exe', '--quit-for-update-now'] }), false);
  assert.equal(isUpdateQuitRequest(args), false);
  assert.equal(isUpdateQuitRequest({ ...args, data: { vantageCommand: 'quit-for-update' } }), true);
  assert.equal(isUpdateQuitRequest({ ...args, isPackaged: false, data: { vantageCommand: 'quit-for-update' } }), false);
});

test('relay exits without a regular desktop session with or without incumbent', () => {
  for (const gotLock of [true, false]) {
    const calls = [];
    relayUpdateQuit({
      requestSingleInstanceLock(data) { calls.push(data); return gotLock; },
      exit(code) { calls.push(code); },
    });
    assert.deepEqual(calls, [{ vantageCommand: 'quit-for-update' }, 0]);
  }
});
