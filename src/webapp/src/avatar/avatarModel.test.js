import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAvatar, selectParts, initialLook, sanitizeLook, optionsFor } from './avatarModel.js';
import { loadAvatar } from './avatarSource.js';
import { paintPreviews } from './avatarPreviews.js';

const names = [
  'Body', 'Body__UpperLegs', 'Head', 'Brows', 'Eyes', 'Eyes__Globe',
  'Shorts', 'Watch', 'Slides', 'HairOriginal', 'HairCrew', 'HairSide',
  'TopTee', 'TopSweat', 'TopPolo', 'BottomShort', 'BottomLong', 'Sneakers',
  'TopTee__fixed1', 'BoneCT', 'BoneEstimate', 'Muscle',
];

function fixture(change = () => {}) {
  const gltf = {
    asset: { version: '2.0', extras: { vantageAvatar: 1 } },
    meshes: names.map(name => ({ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3 }] })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'VEC4', normalized: true },
      { bufferView: 3, componentType: 5125, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [[0, 36], [36, 36], [72, 24], [96, 12]].map(([byteOffset, byteLength]) => ({ buffer: 0, byteOffset, byteLength })),
    buffers: [{ byteLength: 108 }],
  };
  const bin = new ArrayBuffer(108);
  new Float32Array(bin, 0, 9).set([-.2, 0, .02, 0, 1.7, 0, .2, .3, .04]);
  new Float32Array(bin, 36, 9).set([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  new Uint32Array(bin, 96).set([0, 1, 2]);
  change(gltf, bin);
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const size = (json.length + 3) & ~3;
  const bytes = new ArrayBuffer(28 + size + bin.byteLength);
  new Uint32Array(bytes, 0, 5).set([0x46546c67, 2, bytes.byteLength, size, 0x4e4f534a]);
  new Uint8Array(bytes, 20, size).fill(32).set(json);
  new Uint32Array(bytes, 20 + size, 2).set([bin.byteLength, 0x004e4942]);
  new Uint8Array(bytes, 28 + size).set(new Uint8Array(bin));
  return bytes;
}

test('reads only self-contained bounded avatar v1 geometry, never remote resources', () => {
  const { parts } = parseAvatar(fixture());
  assert.deepEqual(parts.map(p => p.name), names);
  assert.equal(parts[0].colors.length, 12);
  assert.throws(() => parseAvatar(fixture().slice(0, -1)));
  for (const corrupt of [
    g => { g.buffers[0].uri = 'https://example.invalid/private'; },
    g => { g.images = [{ uri: 'file:///not-permitted' }]; },
    g => { g.asset.extras.vantageAvatar = 2; },
    g => { g.meshes.splice(0, 1); },
    g => { g.meshes[1].name = 'Body'; },
    g => { g.accessors[0].count = 2 ** 31; },
    g => { g.bufferViews[1].byteOffset = 100; },
    g => { g.accessors[1].componentType = 5125; },
    (_, bin) => { new Uint32Array(bin, 96)[2] = 3; },
    (_, bin) => { new Float32Array(bin)[0] = NaN; },
  ]) assert.throws(() => parseAvatar(fixture(corrupt)));
});

test('each outfit uses one hair, top, lower garment and shoe set; trims are not dyed', () => {
  const model = parseAvatar(fixture());
  const options = optionsFor(model);
  assert.equal(options.hair.length, 3);
  assert.equal(options.top.length, 4);
  for (const hair of options.hair) for (const top of options.top) {
    for (const bottom of options.bottom) for (const shoes of options.shoes) {
      const parts = selectParts(model, { ...initialLook, hair, top, bottom, shoes }, 'skin');
      const shown = parts.map(p => p.name);
      assert.deepEqual(shown.filter(n => options.hair.includes(n)), [hair]);
      assert.deepEqual(shown.filter(n => options.top.includes(n)), top === 'none' ? [] : [top]);
      assert.deepEqual(shown.filter(n => options.bottom.includes(n)), [bottom]);
      assert.equal(shown.includes('Body__UpperLegs'), bottom === 'Shorts');
      assert.equal(shown.includes('Watch'), top !== 'TopSweat');
      assert.deepEqual(shown.filter(n => options.shoes.includes(n)), [shoes]);
      assert.ok(!shown.includes('BoneCT') && !shown.includes('Muscle'));
      if (top === 'TopTee') {
        assert.ok(parts.find(p => p.name === top).tint);
        assert.equal(parts.find(p => p.name === 'TopTee__fixed1').tint, null);
      }
    }
  }
  assert.deepEqual(selectParts(model, initialLook, 'bones').map(p => p.name), ['BoneCT', 'BoneEstimate']);
  assert.ok(selectParts(model, initialLook, 'muscle').some(p => p.name === 'Muscle'));
});

test('invalid or unavailable selections are repaired, never dropping the base shorts', () => {
  const model = parseAvatar(fixture(g => { g.meshes = g.meshes.filter(m => !m.name.startsWith('Bottom')); }));
  const look = sanitizeLook(model, { bottom: 'none', hair: '../unsafe', topColor: 'red' });
  assert.equal(look.bottom, 'Shorts');
  assert.equal(look.hair, 'HairOriginal');
  assert.equal(look.topColor, initialLook.topColor);
  assert.ok(selectParts(model, look, 'skin').find(p => p.name === 'Shorts'));
});

test('manual selection stays in memory and never requests the default model', async () => {
  const bytes = fixture();
  let calls = 0;
  const readDefault = () => { calls++; throw Error('file system'); };
  const local = { size: bytes.byteLength, arrayBuffer: () => bytes };
  assert.equal((await loadAvatar(readDefault, local)).status, 'ready');
  assert.equal((await loadAvatar(readDefault, { size: 80 * 1024 ** 2 })).status, 'invalid');
  assert.equal(calls, 0);
  assert.deepEqual(await loadAvatar(readDefault), { status: 'unavailable' });
  assert.deepEqual(await loadAvatar(() => ({ status: 'missing' })), { status: 'missing' });
  assert.deepEqual(await loadAvatar(() => ({ status: 'ok', bytes: new ArrayBuffer(46) })), { status: 'invalid' });
});

test('thumbnail initialization failure leaves the wardrobe usable and cleans up workers', () => {
  const model = parseAvatar(fixture());
  let stopped = false;
  assert.doesNotThrow(() => paintPreviews(null, model, () => { throw Error('disabled'); }));
  paintPreviews(null, model, () => ({
    postMessage: () => { throw Error('memory'); },
    terminate: () => { stopped = true; },
  }));
  assert.equal(stopped, true);
});
