import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraRows, frameView, moveView, zoomView } from './avatarView.js';

test('fit and face presets centre the selected region on wide and narrow screens', () => {
  const model = { height: 1.74, headCenter: 1.61, depth: .04 };
  for (const aspect of [.4, 1, 1.8]) {
    const full = frameView(model, 'front');
    const camera = cameraRows(full, aspect);
    assert.ok(Math.abs(camera[5] * 1.74 + camera[7]) < 1);
    assert.ok(camera[7] > -1);
    assert.ok(camera[0] * .3 < 1);
    assert.ok(camera[10] < 0);
    const face = cameraRows(frameView(model, 'face'), aspect);
    assert.ok(Math.abs(face[5] * 1.61 + face[7]) < .001);
    assert.ok(face[5] > camera[5]);
    assert.ok(cameraRows(frameView(model, 'back'), aspect)[10] > 0);
  }
});

test('zoom and rotation are bounded; panning leaves the angle alone', () => {
  const start = frameView({ height: 1.74, headCenter: 1.61, depth: .04 }, 'front');
  assert.ok(zoomView(start, 10000).zoom <= 10);
  assert.ok(zoomView(start, .001).zoom >= .6);
  const moved = moveView(start, .2, 5, false);
  assert.ok(Math.abs(moved.pitch) <= 1.4);
  assert.notEqual(moved.yaw, start.yaw);
  const pan = moveView(start, .1, .1, true);
  assert.equal(pan.yaw, start.yaw);
  assert.notEqual(pan.x, start.x);
});
