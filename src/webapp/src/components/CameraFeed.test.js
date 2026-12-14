import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cameraFeedSource = readFileSync(new URL('./CameraFeed.jsx', import.meta.url), 'utf8');

test('CameraFeed routes visible status labels through the display language layer', () => {
  assert.ok(cameraFeedSource.includes('useDisplayLanguage()'));
  assert.ok(cameraFeedSource.includes("t('camera_feed.ready')"));
  assert.ok(cameraFeedSource.includes("t('camera_feed.live')"));
  assert.ok(cameraFeedSource.includes("t('camera_feed.dark_frame')"));
  assert.ok(!cameraFeedSource.includes("'Camera Ready'"));
  assert.ok(!cameraFeedSource.includes("'LIVE'"));
  assert.equal(
    [...cameraFeedSource].some((ch) => ch.charCodeAt(0) > 127),
    false,
  );
});

test('CameraFeed only opens the live stream when the dashboard is visible', () => {
  assert.ok(cameraFeedSource.includes('export default function CameraFeed({ isVisible = false, privacyRevealed = false })'));
  assert.ok(cameraFeedSource.includes('status.online && isVisible && privacyRevealed'));
  assert.ok(cameraFeedSource.includes("buildBackendUrl('/api/v1/camera/stream')"));
});

test('CameraFeed surfaces dark live frames from backend status', () => {
  assert.ok(cameraFeedSource.includes('camera_frame_dark: Boolean(data.camera_frame_dark)'));
  assert.ok(cameraFeedSource.includes('status.camera_frame_dark'));
  assert.ok(cameraFeedSource.includes('className="camera-feed-dark-warning"'));
  assert.equal(cameraFeedSource.includes("top: '50%'"), false);
  assert.equal(cameraFeedSource.includes('&& !status.camera_frame_dark'), false);
});

test('the camera title and status stay separate from the private detection controls', () => {
  const [header, footer] = cameraFeedSource.split('className="dashboard-media-footer"');
  assert.match(header, /className="dashboard-media-heading"/);
  assert.match(header, /className="camera-feed-status"/);
  assert.match(footer, /previewEnabled && \(\s*<button[^>]+className="camera-detection-toggle"/);
  assert.match(footer, /aria-pressed=\{status.show_person_box\}/);
});
