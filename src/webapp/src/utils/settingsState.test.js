import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettingsState, openSettingsPath, saveSettingsState } from './settingsState.js';
import { createPlatformAdapter } from './platformAdapter.js';

function nativePlatform(requestConfiguration) {
  return createPlatformAdapter({ descriptor: { kind: 'electron' }, requestConfiguration });
}

test('font size and transparency round-trip with the desktop transport and tolerate older settings', async () => {
  const settings = {};
  const calls = [];
  const platform = nativePlatform(async (method, path, payload) => {
    assert.equal(path, '/api/v1/settings');
    if (method === 'PUT') {
      calls.push(payload);
      Object.assign(settings, payload);
    }
    return { settings };
  });
  const initial = (await loadSettingsState(platform)).settings;
  assert.equal(initial.fontSizePercent, 100);
  assert.equal(initial.reduceTransparency, false);
  const updated = (await saveSettingsState({ fontSizePercent: 113, reduceTransparency: true }, platform)).settings;
  assert.deepEqual(calls.at(-1), { font_size_percent: 113, reduce_transparency: true });
  assert.equal(updated.fontSizePercent, 113);
  assert.equal(updated.reduceTransparency, true);
  await saveSettingsState({ theme: 'light' }, platform);
  const restored = (await saveSettingsState({ reduceTransparency: false }, platform)).settings;
  assert.equal(restored.fontSizePercent, 113);
  assert.equal(restored.reduceTransparency, false);
  assert.deepEqual(calls.at(-1), { reduce_transparency: false });
  Object.assign(settings, { font_size_percent: 250, reduce_transparency: 'yes' });
  const invalid = (await loadSettingsState(platform)).settings;
  assert.equal(invalid.fontSizePercent, 100);
  assert.equal(invalid.reduceTransparency, false);
});

test('Chinese font choice uses the canonical JSON field and survives unrelated saves', async () => {
  let settings = {};
  const calls = [];
  const platform = nativePlatform(async (method, _path, payload) => {
    if (method === 'PUT') {
      calls.push(payload);
      settings = { ...settings, ...payload };
    }
    return { settings };
  });
  assert.equal((await loadSettingsState(platform)).settings.chineseFontFamily, 'microsoft-yahei');
  for (const font of ['microsoft-yahei', 'noto-sans-sc', 'microsoft-jhenghei', 'pingfang-sc']) {
    assert.equal((await saveSettingsState({ chineseFontFamily: font }, platform)).settings.chineseFontFamily, font);
    assert.deepEqual(calls.at(-1), { chinese_font_family: font });
  }
  await saveSettingsState({ theme: 'light', displayLanguage: 'en-US' }, platform);
  assert.equal((await loadSettingsState(platform)).settings.chineseFontFamily, 'pingfang-sc');
  settings.chinese_font_family = 'invalid';
  assert.equal((await loadSettingsState(platform)).settings.chineseFontFamily, 'microsoft-yahei');
});

test('settings adapter translates canonical payloads for every UI without owning persistence', async () => {
  let saved;
  const platform = nativePlatform(async (method, path, payload) => {
    assert.equal(path, '/api/v1/settings');
    if (method === 'PUT') saved = payload;
    return { settings: { theme: 'light', action_plan_check_interval_minutes: 0, voice_api_key: '********', voice_has_api_key: true } };
  });
  const result = await saveSettingsState({ theme: 'light', actionPlanCheckIntervalMinutes: 0, backgroundMode: 'prewarm' }, platform);
  assert.deepEqual(saved, { theme: 'light', action_plan_check_interval_minutes: 0 });
  assert.equal(result.mode, 'electron');
  assert.equal(result.settings.actionPlanCheckIntervalMinutes, 0);
  assert.equal(result.settings.voiceHasApiKey, true);
  assert.equal(Object.hasOwn(result.settings, 'backgroundMode'), false);
});

test('settings read failures reject without returning writable defaults', async () => {
  const backendError = new Error('backend unavailable');
  await assert.rejects(loadSettingsState(nativePlatform(async () => { throw backendError; })), (error) => error === backendError);
});

test('settings mutation failures do not apply native effects or claim success', async () => {
  let applied = false;
  const platform = createPlatformAdapter({
    requestConfiguration: async () => { throw new Error('not saved'); },
    applySavedPreferences: async () => { applied = true; },
  });
  await assert.rejects(saveSettingsState({ theme: 'light' }, platform), /not saved/);
  assert.equal(applied, false);
});

test('opening settings paths is capability-based and unavailable in a browser', async () => {
  assert.equal(await openSettingsPath('logs', createPlatformAdapter()), false);
  const calls = [];
  const platform = createPlatformAdapter({ openSettingsPath: async key => { calls.push(key); return { opened: true }; } });
  assert.equal(await openSettingsPath('logs', platform), true);
  assert.deepEqual(calls, ['logs']);
});

test('body-analysis settings round-trip through the shared JSON settings API', async () => {
  let saved;
  const platform = nativePlatform(async (method, path, payload) => {
    assert.equal(path, '/api/v1/settings');
    if (method === 'PUT') saved = payload;
    return { settings: {
      body_analysis_enabled: true,
      body_analysis_leg_dir: 'leg-directory',
      body_analysis_scalp_dir: 'scalp-directory',
      body_analysis_model_dir: 'model-directory',
    } };
  });
  const result = await saveSettingsState({
    bodyAnalysisEnabled: true,
    bodyAnalysisLegDir: 'leg-directory',
    bodyAnalysisScalpDir: 'scalp-directory',
    bodyAnalysisModelDir: 'model-directory',
  }, platform);
  assert.deepEqual(saved, {
    body_analysis_enabled: true,
    body_analysis_leg_dir: 'leg-directory',
    body_analysis_scalp_dir: 'scalp-directory',
    body_analysis_model_dir: 'model-directory',
  });
  assert.equal(result.settings.bodyAnalysisEnabled, true);
  assert.equal(result.settings.bodyAnalysisLegDir, 'leg-directory');
});

test('sleep chart modes round-trip with explicit partial updates and old-server defaults', async () => {
  let settings = {};
  const calls = [];
  const platform = nativePlatform(async (method, _path, payload) => {
    if (method === 'PUT') {
      calls.push(payload);
      settings = { ...settings, ...payload };
    }
    return { settings };
  });
  assert.equal((await loadSettingsState(platform)).settings.sleepChartMode, 'segments');
  for (const mode of ['total', 'segments', 'monthly', 'rolling']) {
    assert.equal((await saveSettingsState({ sleepChartMode: mode }, platform)).settings.sleepChartMode, mode);
    assert.deepEqual(calls.at(-1), { sleep_chart_mode: mode });
  }
  // The general settings form does not edit this preference. Its stale save
  // must omit the field, preserving changes made from the chart meanwhile.
  await saveSettingsState({ theme: 'light', displayLanguage: 'en-US' }, platform);
  assert.deepEqual(calls.at(-1), { theme: 'light', display_language: 'en-US' });
  assert.equal((await loadSettingsState(platform)).settings.sleepChartMode, 'rolling');
});

test('invalid sleep mode submissions are sent to shared backend validation without coercion', async () => {
  let submitted;
  const platform = nativePlatform(async (_method, _path, payload) => {
    submitted = payload;
    throw new Error('sleep_chart_mode rejected');
  });
  await assert.rejects(saveSettingsState({ sleepChartMode: 'weekly' }, platform), /rejected/);
  assert.deepEqual(submitted, { sleep_chart_mode: 'weekly' });
});
