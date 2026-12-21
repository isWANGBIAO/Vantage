import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, link, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPlatformAdapter } from './platformAdapter.js';
import avatarFile from './avatarFile.cjs';

test('avatar capability passes no caller-controlled file name or URL', async () => {
  const browser = createPlatformAdapter();
  assert.equal(browser.capabilities.readAvatar, false);
  assert.deepEqual(await browser.readAvatar(), { status: 'missing' });
  const calls = [];
  const native = createPlatformAdapter({ readAvatar: (...args) => { calls.push(args); } });
  await native.readAvatar('../document');
  assert.deepEqual(calls, [[]]);
});

test('only a bounded, regular GLB in the private model folder is read', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'vantage-avatar-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const read = () => avatarFile.readAvatar(root);
  assert.deepEqual(await read(), { status: 'missing' });
  const dir = path.join(root, 'models', 'avatar');
  const file = path.join(dir, 'avatar.glb');
  await mkdir(dir, { recursive: true });
  await writeFile(file, 'private text disguised as binary data');
  assert.deepEqual(await read(), { status: 'invalid' });
  const header = new Uint32Array([0x46546c67, 2, 32, 4, 0x4e4f534a, 0x20207d7b, 0, 0x004e4942]);
  await writeFile(file, header);
  const result = await read();
  assert.equal(result.status, 'ok');
  assert.deepEqual(new Uint32Array(result.bytes), header);
  await link(file, path.join(root, 'linked'));
  assert.deepEqual(await read(), { status: 'invalid' });
  await rm(file);
  await writeFile(file, header);
  await truncate(file, 64 * 1024 * 1024 + 1);
  assert.deepEqual(await read(), { status: 'invalid' });
});
