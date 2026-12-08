import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DISPLAY_COPY, translate } from './displayCopy.js';

test('Chinese font settings explain local-only fonts and save-to-apply in both languages', () => {
  assert.equal(translate('zh-CN', 'settings.general.chinese_font'), '中文字体');
  assert.equal(translate('en-US', 'settings.general.chinese_font'), 'Chinese font');
  const chinese = translate('zh-CN', 'settings.general.chinese_font_hint');
  const english = translate('en-US', 'settings.general.chinese_font_hint');
  assert.match(chinese, /本机已安装/);
  assert.match(chinese, /不会自动下载/);
  assert.match(chinese, /保存后生效/);
  assert.match(chinese, /后备字体/);
  assert.match(english, /locally installed/);
  assert.match(english, /no fonts are downloaded/);
  assert.match(english, /Save to apply/);
  assert.match(english, /fallback fonts/);
});

test('Never Stop navigation has localized labels', () => {
  assert.equal(translate('zh-CN', 'app.nav.never_stop'), 'Never Stop');
  assert.equal(translate('en-US', 'app.nav.never_stop'), 'Never Stop');
});

test('Body Analysis subpages and optional setup have aligned translations', () => {
  const keys = [
    'app.nav.body_analysis', 'body_analysis.title', 'body_analysis.tab.dark_circles',
    'body_analysis.tab.leg', 'body_analysis.tab.scalp', 'body_analysis.install',
    'body_analysis.environment_missing', 'body_analysis.no_verified_trend',
    'body_analysis.leg_proxy_notice', 'body_analysis.no_verified_scalp_trend',
    'body_analysis.status_checking', 'body_analysis.missing_model',
    'body_analysis.missing_python', 'body_analysis.missing_cuda',
  ];
  for (const language of ['en-US', 'zh-CN']) {
    for (const key of keys) assert.ok(DISPLAY_COPY[language][key], `${language} missing ${key}`);
  }
});

test('expense copy names actual and daily consumption without changing forecast spend', () => {
  assert.equal(translate('zh-CN', 'expense.period_spend', { value: '10' }), '实际消费 10');
  assert.equal(translate('zh-CN', 'expense.daily_average', { value: '10' }), '日均消费 10');
  assert.equal(translate('zh-CN', 'expense.balance_chart_title'), '资产与消费趋势');
  assert.equal(translate('en-US', 'expense.period_spend', { value: '10' }), 'Actual consumption 10');
  assert.equal(translate('en-US', 'expense.daily_average', { value: '10' }), 'Daily consumption 10');
  assert.equal(translate('en-US', 'expense.forecast_planned_spend'), 'Planned monthly spend');
});

const UI_SOURCE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const MANUAL_KEYS = [
  'app.language.follow_system',
  'app.language.zh_cn',
  'app.language.en_us',
  'app.theme.switch_to_light',
  'app.theme.switch_to_dark',
  'plots.chart.support',
  'face_history.trend.day',
  'face_history.trend.week',
  'face_history.trend.month',
  'face_history.trend.all',
];

function collectUiFiles(dirPath, results = []) {
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectUiFiles(entryPath, results);
      continue;
    }

    if (!/\.(jsx|js|cjs)$/.test(entry.name) || /\.test\./.test(entry.name)) {
      continue;
    }

    results.push(entryPath);
  }

  return results;
}

function collectReferencedKeys() {
  const referenced = new Set(MANUAL_KEYS);
  const patterns = [
    /\bt\('([^']+)'/g,
    /labelKey:\s*'([^']+)'/g,
  ];

  for (const filePath of collectUiFiles(UI_SOURCE_ROOT)) {
    const source = readFileSync(filePath, 'utf8');
    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(source))) {
        referenced.add(match[1]);
      }
    }
  }

  return [...referenced].sort();
}

test('displayCopy defines translations for every referenced UI key', () => {
  const referencedKeys = collectReferencedKeys();

  for (const language of ['en-US', 'zh-CN']) {
    const missing = referencedKeys.filter((key) => !(key in DISPLAY_COPY[language]));
    assert.deepEqual(missing, [], `${language} is missing keys: ${missing.join(', ')}`);
  }
});

test('displayCopy keeps en-US and zh-CN key sets aligned', () => {
  const enKeys = Object.keys(DISPLAY_COPY['en-US']).sort();
  const zhKeys = Object.keys(DISPLAY_COPY['zh-CN']).sort();

  assert.deepEqual(zhKeys, enKeys);
});

test('displayCopy removes obsolete background performance mode labels', () => {
  for (const language of ['en-US', 'zh-CN']) {
    for (const key of [
      'settings.performance.background_mode',
      'settings.performance.balanced',
      'settings.performance.prewarm',
      'settings.performance.power_saver',
    ]) {
      assert.equal(key in DISPLAY_COPY[language], false, language + ' should not define ' + key);
    }
  }
});

test('camera detection copy describes relaxed foreground face detection', () => {
  assert.equal(DISPLAY_COPY['en-US']['camera_feed.enable_detection'], 'Enable foreground face detection');
  assert.equal(DISPLAY_COPY['zh-CN']['camera_feed.enable_detection'], '开启前景人脸检测');
  assert.equal(DISPLAY_COPY['en-US']['camera_feed.disable_detection'], 'Disable foreground face detection');
  assert.equal(DISPLAY_COPY['zh-CN']['camera_feed.disable_detection'], '关闭前景人脸检测');
});

test('displayCopy includes Expense Sheet JSON copy labels in both languages', () => {
  for (const key of [
    'expense.copy_json',
    'expense.copy_json_copied',
    'expense.copy_json_failed',
    'expense.copy_json_unavailable',
    'expense.purchase.title',
    'expense.purchase.regenerate',
    'expense.purchase.copy_json',
    'expense.purchase.dismiss',
    'expense.purchase.dismissed_count',
    'expense.purchase.show_dismissed',
    'expense.purchase.hide_dismissed',
    'expense.purchase.restore_dismissed',
    'expense.purchase.recommendation_count',
    'expense.purchase.clear_dismissed',
    'expense.purchase.clear_dismissed_title',
    'expense.purchase.mix_summary',
    'expense.purchase.mode_contextual',
    'expense.purchase.mode_random',
  ]) {
    assert.ok(DISPLAY_COPY['en-US'][key], `en-US missing ${key}`);
    assert.ok(DISPLAY_COPY['zh-CN'][key], `zh-CN missing ${key}`);
  }
});

test('displayCopy includes provider mode and build info labels in both languages', () => {
  for (const key of [
    'settings.provider.mode.inherit_ai',
    'settings.provider.mode.custom',
    'settings.provider.inherited_from_ai',
    'settings.provider.inherited_key_available',
    'settings.about.build_date',
    'settings.about.build_commit',
  ]) {
    assert.ok(DISPLAY_COPY['en-US'][key], `${key} should exist in English copy`);
    assert.ok(DISPLAY_COPY['zh-CN'][key], `${key} should exist in Chinese copy`);
  }
});

test('displayCopy includes partial storage scan labels in both languages', () => {
  assert.ok(DISPLAY_COPY['en-US']['dashboard.stat.storage_partial']);
  assert.ok(DISPLAY_COPY['zh-CN']['dashboard.stat.storage_partial']);
});

test('displayCopy distinguishes focus detection states in both languages', () => {
  const expected = {
    'dashboard.stat.focus_time': ['Focus Time', '专注时长'],
    'dashboard.stat.away_time': ['Away Time', '离开时长'],
    'dashboard.stat.duration_under_minute': ['Under 1 min', '不足 1 分钟'],
    'dashboard.stat.duration_minutes': ['{value} min', '{value} 分钟'],
    'dashboard.stat.duration_hours': ['{value} hr', '{value} 小时'],
    'dashboard.stat.duration_hours_minutes': ['{hours} hr {minutes} min', '{hours} 小时 {minutes} 分钟'],
    'dashboard.stat.duration_days': ['{value} day', '{value} 天'],
    'dashboard.stat.duration_days_hours': ['{days} day {hours} hr', '{days} 天 {hours} 小时'],
    'dashboard.stat.duration_days_plural': ['{value} days', '{value} 天'],
    'dashboard.stat.duration_days_hours_plural': ['{days} days {hours} hr', '{days} 天 {hours} 小时'],
    'dashboard.stat.focus_present': ['Focus detected · limit: {value} min', '持续专注中 · 阈值：{value} 分钟'],
    'dashboard.stat.focus_absent': ['Away detected · focus grace period active', '检测到离座 · 专注宽限中'],
    'dashboard.stat.focus_absent_confirmed': ['Away confirmed · focus session reset', '已确认离座 · 专注会话已重置'],
    'dashboard.stat.focus_unavailable': ['Measurement unavailable · timer paused', '测量暂不可用 · 计时已暂停'],
  };

  for (const [key, [english, chinese]] of Object.entries(expected)) {
    assert.equal(DISPLAY_COPY['en-US'][key], english);
    assert.equal(DISPLAY_COPY['zh-CN'][key], chinese);
  }
});

test('displayCopy includes Action Plan context limit warning labels in both languages', () => {
  for (const key of [
    'action_plan.context_limit.title',
    'action_plan.context_limit.message',
    'action_plan.recommendation.title',
    'action_plan.recommendation.message',
    'action_plan.input.estimated',
    'action_plan.input.recorded',
  ]) {
    assert.ok(DISPLAY_COPY['en-US'][key], `${key} should exist in English copy`);
    assert.ok(DISPLAY_COPY['zh-CN'][key], `${key} should exist in Chinese copy`);
  }
});

test('Action Plan interval validation copy interpolates the shared maximum', () => {
  assert.equal(
    translate('en-US', 'action_plan.auto.invalid', { max: '35,791' }),
    'Enter whole minutes from 0 to 35,791; 0 disables checks',
  );
  assert.equal(
    translate('zh-CN', 'action_plan.auto.invalid', { max: '35,791' }),
    '请输入 0–35,791 的整数分钟数，0 表示关闭',
  );
});
