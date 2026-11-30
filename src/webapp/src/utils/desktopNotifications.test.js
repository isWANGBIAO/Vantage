import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import desktop from './desktopNotifications.cjs';
import transport from './backendTransport.cjs';
import connections from './backendConnection.cjs';

const { createDesktopNotifications, startSedentaryNotifications, DESKTOP_NOTIFICATIONS_PATH } = desktop;
const { createDesktopNotificationsRequester, createBackendJsonRequester } = transport;

test('all callers can show native notifications and observe click, show and failure', () => {
  let current;
  const calls = [];
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); current = this; this.options = options; }
    show() { this.emit('show'); }
  }
  const native = createDesktopNotifications({ Notification, onError: error => calls.push(error) });
  native.show({ title: 'Vantage', body: 'Take a break' }, {
    click: () => calls.push('click'),
    shown: () => calls.push('shown'),
  });
  assert.equal(current.options.body, 'Take a break');
  current.emit('click');
  current.emit('failed', {}, 'blocked by OS');
  assert.deepEqual(calls, ['shown', 'click', 'blocked by OS']);
  assert.throws(() => createDesktopNotifications({}).show({}), /unavailable/);
});

test('background delivery validates typed events and ignores late replies after quit', async () => {
  const seen = [];
  const controller = new AbortController();
  let finishSecondDrain;
  let calls = 0;
  const started = new Promise(resolve => {
    startSedentaryNotifications({
      drain: signal => {
        if (++calls === 1) {
          return { events: [
            { kind: 'sedentary', minutes: 20 }, { kind: 'other', minutes: 22 },
            { kind: 'sedentary', minutes: '21' }, { kind: 'sedentary', minutes: -1 },
          ] };
        }
        return new Promise(complete => { finishSecondDrain = complete; resolve(signal); });
      },
      show: minutes => seen.push(minutes),
      signal: controller.signal,
      intervalMs: 1,
    });
  });
  const [signal] = await Promise.all([started, delay(15)]);
  controller.abort();
  assert.equal(signal.aborted, true);
  finishSecondDrain({ events: [{ kind: 'sedentary', minutes: 40 }] });
  await delay(5);
  assert.deepEqual(seen, [20]);
  assert.equal(calls, 2);
});

test('the drains use one authenticated loopback endpoint and the general requester rejects it', async t => {
  const incoming = [];
  const server = createServer((req, res) => {
    incoming.push({ method: req.method, path: req.url, token: req.headers['x-vantage-desktop-notification-token'] });
    res.end('{"events":[{"kind":"sedentary","minutes":22}]}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const connection = connections.resolveBackendConnection({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  const token = 'a'.repeat(64);
  assert.throws(() => createDesktopNotificationsRequester({ connection, token: 'invalid' }), /Invalid/);
  const drain = createDesktopNotificationsRequester({ connection, token });
  assert.deepEqual(await drain(), { events: [{ kind: 'sedentary', minutes: 22 }] });
  await assert.rejects(createBackendJsonRequester({ connection })('POST', DESKTOP_NOTIFICATIONS_PATH), /Unsupported/);
  assert.deepEqual(incoming, [{ method: 'POST', path: DESKTOP_NOTIFICATIONS_PATH, token }]);
});
