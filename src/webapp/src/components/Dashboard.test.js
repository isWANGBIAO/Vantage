import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatTemperature } from './hardwareTemperature.js';
import { translate } from '../utils/displayCopy.js';

const dashboardSource = readFileSync(new URL('./Dashboard.jsx', import.meta.url), 'utf8');

test('Dashboard renders the full-width activity row after the clock card and before media', () => {
  const header = dashboardSource.indexOf('className="glass-panel dashboard-top-row"');
  const timeline = dashboardSource.indexOf('<DashboardActivityTimeline time={time} isVisible={isVisible} />');
  const media = dashboardSource.indexOf('className="dashboard-media-grid"');
  assert.ok(header >= 0 && header < timeline && timeline < media);
});

test('both snapshot cards share a private-by-default reveal state with the camera', () => {
  assert.match(dashboardSource, /\[mediaPrivacyRevealed, setMediaPrivacyRevealed\] = useState\(false\)/);
  const cards = [...dashboardSource.matchAll(/<SnapshotCard\s+([\s\S]*?)\n\s+\/>/g)];
  assert.equal(cards.length, 2);
  for (const [, props] of cards) {
    assert.match(props, /revealed=\{mediaPrivacyRevealed\}/);
    assert.match(props, /onToggle=\{toggleMediaPrivacy\}/);
  }
  assert.match(dashboardSource, /image && revealed \? \(\s*<img/);
});

test('Dashboard uses the backend capture forecast instead of HEAD headers or a hard-coded cadence', () => {
  assert.ok(dashboardSource.includes('getStorageForecastPresentation(stats?.storage_forecast)'));
  assert.ok(dashboardSource.includes('t(storageForecastPresentation.remaining.key, storageForecastPresentation.remaining.params)'));
  assert.ok(dashboardSource.includes('t(storageForecastPresentation.averageCapture.key, storageForecastPresentation.averageCapture.params)'));
  assert.ok(!dashboardSource.includes("method: 'HEAD'"));
  assert.ok(!dashboardSource.includes('groupSizeBytes'));
  assert.ok(!dashboardSource.includes('daysLeft.toFixed'));
  assert.match(dashboardSource, /setStats\(\(previous\) => previous \? \{\s*\.\.\.previous,\s*storage_forecast: null,/);
});

test('temperature readouts keep measured zero and localize missing sensor data independently', () => {
  for (const [language, expected] of [['zh-CN', 'CPU 温度：不可用 · GPU 温度：52.3 °C'], ['en-US', 'CPU temp: Unavailable · GPU temp: 52.3 °C']]) {
    const t = translate.bind(null, language);
    assert.equal(t('dashboard.stat.hardware_temperatures', {
      cpu: formatTemperature(null, t), gpu: formatTemperature(52.34, t),
    }), expected);
    for (const missing of [undefined, NaN, Infinity, '0']) {
      assert.equal(formatTemperature(missing, t), t('dashboard.stat.temperature_unavailable'));
    }
    assert.equal(formatTemperature(0, t), '0 °C');
  }
});

test('Dashboard keeps startup prewarm polling active while delegating geolocation prompting to a policy helper', () => {
  assert.ok(dashboardSource.includes('export default function Dashboard({ isVisible = false })'));
  assert.ok(dashboardSource.includes('const statsInterval = setInterval(() => void fetchStats(), 5000);'));
  assert.ok(dashboardSource.includes('shouldUseDashboardGeolocation'));
  assert.ok(dashboardSource.includes('isVisible = false'));
});

test('Dashboard forwards the complete browser position through the location query helper', () => {
  assert.ok(dashboardSource.includes("import { buildBrowserLocationQuery } from '../utils/locationSample.js';"));
  assert.ok(dashboardSource.includes('const locationQuery = buildBrowserLocationQuery(position);'));
  assert.ok(dashboardSource.includes("const url = locationQuery ? `/api/v1/system/air-quality?${locationQuery}` : '/api/v1/system/air-quality';"));
  assert.ok(dashboardSource.includes('void fetchAqiBackend(position);'));
});

test('Dashboard requests a fresh high-accuracy fix without changing permission or visibility policy', () => {
  assert.ok(dashboardSource.includes('shouldUseDashboardGeolocation({ isVisible: allowPrompt, permissionState })'));
  assert.ok(dashboardSource.includes('navigator.geolocation.getCurrentPosition('));
  assert.ok(dashboardSource.includes('enableHighAccuracy: true'));
  assert.ok(dashboardSource.includes('maximumAge: 0'));
  assert.ok(dashboardSource.includes('timeout: 10000'));
});

test('Dashboard passes visibility into CameraFeed so hidden prewarm does not stream video', () => {
  assert.ok(dashboardSource.includes('<CameraFeed isVisible={isVisible} privacyRevealed={mediaPrivacyRevealed} />'));
});

test('Dashboard sends an explicit local-app intent header for opening folders', () => {
  assert.ok(dashboardSource.includes("'X-Vantage-Intent': 'open-folder'"));
});

test('Dashboard throttles repeated backend polling errors', () => {
  assert.ok(dashboardSource.includes('pollErrorLoggedRef'));
  assert.ok(dashboardSource.includes('logPollErrorOnce'));
});

test('Dashboard marks truncated storage scans as a lower-bound estimate', () => {
  assert.ok(dashboardSource.includes('stats?.storage_scan_truncated'));
  assert.ok(dashboardSource.includes("t('dashboard.stat.storage_partial')"));
  assert.ok(dashboardSource.includes("'≥ '"));
});

test('Dashboard delegates focus-state rendering to a behavioral helper', () => {
  assert.ok(dashboardSource.includes('getFocusStatusPresentation,'));
  assert.ok(dashboardSource.includes('getFocusStatusPresentation(healthStats)'));
  assert.ok(dashboardSource.includes('title={t(focusStatusPresentation.titleKey)}'));
  assert.ok(dashboardSource.includes('value={t(focusStatusPresentation.valueKey, focusStatusPresentation.valueParams)}'));
  assert.ok(!dashboardSource.includes("title={t('dashboard.stat.focus_time')}"));
});

test('Dashboard downgrades stale focus UI on every health polling failure', () => {
  assert.ok(dashboardSource.includes('degradeFocusHealthSnapshot'));
  assert.ok(dashboardSource.includes('isValidFocusHealthSnapshot'));
  assert.ok(dashboardSource.includes('setHealthStats((previous) => degradeFocusHealthSnapshot(previous));'));
  assert.ok(dashboardSource.includes('if (!isValidFocusHealthSnapshot(data))'));
});
