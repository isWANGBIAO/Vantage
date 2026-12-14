import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translate } from '../utils/displayCopy.js';

const settingsSource = readFileSync(new URL('./Settings.jsx', import.meta.url), 'utf8');

test('text size and transparency are saved together rather than applied while editing', () => {
  for (const key of ['fontSizePercent', 'reduceTransparency']) {
    assert.ok(settingsSource.includes(`${key}: nextState.settings.${key}`));
    assert.ok(settingsSource.includes(`${key}: savedState.settings.${key}`));
  }
  const general = settingsSource.slice(settingsSource.indexOf('const renderGeneral'), settingsSource.indexOf('const renderProvider ='));
  assert.match(general, /id="settings-font-size"\s+type="range"\s+min=\{MIN_FONT_SIZE_PERCENT\}\s+max=\{MAX_FONT_SIZE_PERCENT\}/);
  assert.ok(general.includes('fontSizePercent = event.target.valueAsNumber'));
  assert.ok(general.includes('fontSizePercent: DEFAULT_FONT_SIZE_PERCENT'));
  assert.ok(general.includes('fontFamily: getFontFamilies(form.chineseFontFamily).main'));
  assert.ok(general.includes('fontSize: `${form.fontSizePercent}%`'));
  assert.match(general, /id="settings-reduce-transparency"\s+role="switch"\s+type="checkbox"/);
  assert.ok(general.includes('reduceTransparency = event.target.checked'));
  assert.doesNotMatch(general, /onSettingsApplied|saveSettingsState|dispatchEvent/);
  for (const language of ['en-US', 'zh-CN']) {
    const preview = translate(language, 'settings.general.font_size_sample');
    assert.match(preview, /今日活动/);
    assert.match(preview, /Today’s activity/);
    assert.match(translate(language, 'settings.general.font_size_reset_label'), /100%/);
  }
});

test('General settings exposes a saved local Chinese font choice independent of display language', () => {
  assert.match(settingsSource, /chineseFontFamily: 'microsoft-yahei'/);
  for (const id of ['microsoft-yahei', 'noto-sans-sc', 'microsoft-jhenghei', 'pingfang-sc']) {
    assert.ok(settingsSource.includes(`value: '${id}'`), id);
  }
  assert.match(settingsSource, /aria-label=\{t\('settings\.general\.chinese_font'\)\}/);
  assert.match(settingsSource, /aria-describedby="settings-chinese-font-hint"/);
  assert.match(settingsSource, /value=\{form\.chineseFontFamily\}/);
  assert.match(settingsSource, /chineseFontFamily: nextState\.settings\.chineseFontFamily \|\| 'microsoft-yahei'/);
  assert.match(settingsSource, /chineseFontFamily: savedState\.settings\.chineseFontFamily \|\| 'microsoft-yahei'/);
  assert.ok(settingsSource.includes('`chineseFontFamily=${form.chineseFontFamily}`'));
  assert.ok(settingsSource.includes('form.chineseFontFamily,'));
  const dropdown = settingsSource.slice(settingsSource.indexOf('<SettingsRow label={t(\'settings.general.chinese_font\')}'),
    settingsSource.indexOf('<SettingsRow label={t(\'settings.general.theme\')}'));
  assert.match(dropdown, /setForm\(\(prev\) => \(\{ \.\.\.prev, chineseFontFamily: event\.target\.value \}\)\)/);
  assert.doesNotMatch(dropdown, /onSettingsApplied|saveSettingsState|dispatchEvent/);
  assert.match(settingsSource, /await saveSettingsState\(form\)[\s\S]*?onSettingsApplied\?\.\(savedState\.settings\)/);
});

test('Settings exposes the six formal settings sections without image generation', () => {
  for (const sectionKey of [
    'settings.section.general',
    'settings.section.ai_provider',
    'settings.section.voice_provider',
    'settings.section.data_logs',
    'settings.section.performance',
    'settings.section.about',
  ]) {
    assert.ok(settingsSource.includes(sectionKey), `${sectionKey} should be defined`);
  }
  assert.ok(settingsSource.includes('t(section.labelKey)'));
  assert.equal(settingsSource.includes('settings.section.image_provider'), false);
});

test('Settings exposes automatic theme mode and independent voice provider controls', () => {
  assert.ok(settingsSource.includes("value: 'auto'"));
  assert.ok(settingsSource.includes('settings.general.theme_auto'));
  assert.ok(settingsSource.includes('themeMode'));
  assert.ok(settingsSource.includes('renderVoiceProvider'));
  assert.ok(settingsSource.includes('voiceBaseUrl'));
  assert.ok(settingsSource.includes('voiceApiKey'));
  assert.ok(settingsSource.includes('voiceModel'));
  assert.ok(settingsSource.includes('voiceProviderMode'));
  assert.ok(settingsSource.includes('voiceModels'));
  assert.ok(settingsSource.includes('settings.voice_provider.base_url'));
  assert.ok(settingsSource.includes('settings.voice_provider.api_key'));
  assert.ok(settingsSource.includes('settings.voice_provider.model'));
  assert.ok(settingsSource.includes('settings.provider.mode.inherit_ai'));
  assert.ok(settingsSource.includes('refreshSpecialProviderModels'));
  assert.ok(settingsSource.includes('/api/v1/providers/models/discover'));
});

test('Settings no longer exposes image generation provider controls', () => {
  assert.equal(settingsSource.includes('renderImageProvider'), false);
  assert.equal(settingsSource.includes('settings.image_provider.base_url'), false);
  assert.equal(settingsSource.includes('settings.image_provider.api_key'), false);
  assert.equal(settingsSource.includes('settings.image_provider.model'), false);
  assert.equal(settingsSource.includes('showImageApiKey'), false);
});

test('Settings masks provider API key until the user reveals it', () => {
  assert.ok(settingsSource.includes('showApiKey'));
  assert.ok(settingsSource.includes("type={showApiKey ? 'text' : 'password'}"));
  assert.ok(settingsSource.includes('settings.provider.show_key'));
  assert.ok(settingsSource.includes('settings.provider.hide_key'));
});

test('Settings saves provider config and refreshes available LLM models', () => {
  assert.ok(settingsSource.includes('saveSettingsState'));
  assert.ok(settingsSource.includes('/api/v1/models'));
  assert.ok(settingsSource.includes("vantage:llm-models-updated"));
  assert.ok(settingsSource.includes('providerConfig'));
  assert.ok(settingsSource.includes('default_model'));
  assert.equal(settingsSource.includes('backgroundMode'), false);
});

test('Settings form normalization preserves canonical model config and provider capability fields', () => {
  assert.match(settingsSource, /function normalizeProviderConfigForForm[\s\S]*?return\s*\{[\s\S]*?\.\.\.providerConfig/);
  assert.match(settingsSource, /function createProviderEntry[\s\S]*?return\s*\{\s*\.\.\.entry/);
});

test('Settings exposes Action Plan startup autogeneration as a performance setting', () => {
  assert.ok(settingsSource.includes('actionPlanAutoGenerate'));
  assert.ok(settingsSource.includes('settings.performance.action_plan_auto_generate'));
  assert.ok(settingsSource.includes('settings.performance.action_plan_auto_generate_hint'));
  assert.equal(settingsSource.includes('BACKGROUND_MODE_OPTIONS'), false);
  assert.equal(settingsSource.includes('settings.performance.background_mode'), false);
  assert.equal(settingsSource.includes('settings.performance.balanced'), false);
  assert.equal(settingsSource.includes('settings.performance.prewarm'), false);
  assert.equal(settingsSource.includes('settings.performance.power_saver'), false);
});

test('Settings renders multi-provider controls and discover refresh', () => {
  assert.ok(settingsSource.includes('addProvider'));
  assert.match(settingsSource, /<ConfirmButton\s[^>]*?onConfirm=\{\(\) => confirmProviderDelete\(currentProviderRoute\)\}/);
  assert.doesNotMatch(settingsSource, /window\.confirm/);
  assert.ok(settingsSource.includes('setDefaultProvider'));
  assert.ok(settingsSource.includes('toggleProviderEnabled'));
  assert.ok(settingsSource.includes('/api/v1/models/discover'));
  assert.ok(settingsSource.includes('refreshProviderModels'));
  assert.ok(settingsSource.includes('settings-provider-model-select'));
  assert.ok(settingsSource.includes('currentProvider.models'));
  assert.ok(settingsSource.includes('providerRouteDraft'));
  assert.ok(settingsSource.includes('commitProviderRoute'));
  assert.equal(settingsSource.includes('updateProviderRoute'), false);
  assert.equal(settingsSource.includes("onChange={(event) => updateProvider('model', event.target.value)}\n        />"), false);
});

test('Settings uses real select controls for discovered model lists instead of filtered datalists', () => {
  assert.ok(settingsSource.includes('ModelSelectControl'));
  assert.ok(settingsSource.includes('<select'));
  assert.ok(settingsSource.includes('models.length > 0'));
  assert.equal(settingsSource.includes('<datalist'), false);
  assert.equal(settingsSource.includes('list="settings-voice-models"'), false);
});

test('Settings about page shows version build date and commit', () => {
  assert.ok(settingsSource.includes('settings.about.build_date'));
  assert.ok(settingsSource.includes('settings.about.build_commit'));
  assert.ok(settingsSource.includes('state?.app?.buildDate'));
  assert.ok(settingsSource.includes('state?.app?.buildCommit'));
});
