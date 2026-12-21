import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterize } from './avatarRaster.js';

test('offline fallback projects indexed triangles with depth, tint and transparent margins', () => {
  const mesh = (z, tint) => ({
    positions: [-.8, -.8, z, .8, -.8, z, 0, .8, z], normals: [0,0,1, 0,0,1, 0,0,1],
    triangles: [0,1,2], colors: new Uint16Array(12).fill(65535), tint,
  });
  const axes = [1,0,0,0, 0,1,0,0, 0,0,1,0];
  const pixels = rasterize(64, 64, [...axes, ...axes], [mesh(.2, '#ff0000'), mesh(.6, '#0000ff')]);
  const i = 4 * (32 * 64 + 32);
  assert.equal(pixels[3], 0);
  assert.equal(pixels[i + 3], 255);
  assert.ok(pixels[i] > 190 && pixels[i + 2] < 20);
});
