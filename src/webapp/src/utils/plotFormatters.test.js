import test from 'node:test';
import assert from 'node:assert/strict';

import { buildChartOption } from './plotFormatters.js';

const chart = {
  id: 'sleep-schedule',
  option: {
    xAxis: { type: 'category', data: ['2026-04-20'] },
    yAxis: { type: 'value' },
    series: [{ type: 'line', name: 'Sleep', data: [23.5] }],
  },
};

test('buildChartOption returns dark chart chrome for the dark theme', () => {
  const option = buildChartOption(chart, 'dark');

  assert.equal(option.textStyle.color, '#f3f7f5');
  assert.equal(option.tooltip.backgroundColor, 'rgba(6, 12, 10, 0.94)');
  assert.equal(option.xAxis.axisLabel.color, 'rgba(214, 232, 224, 0.72)');
  assert.equal(option.yAxis.axisPointer.label.backgroundColor, '#244739');
});

test('buildChartOption keeps the light palette for the light theme', () => {
  const option = buildChartOption(chart, 'light');

  assert.equal(option.textStyle.color, '#10231c');
  assert.equal(option.tooltip.backgroundColor, 'rgba(9, 22, 17, 0.92)');
  assert.equal(option.xAxis.axisLabel.color, 'rgba(19, 45, 37, 0.62)');
  assert.equal(option.yAxis.axisPointer.label.backgroundColor, '#183a2f');
});

test('balance tooltip shows monthly income for forecast points', () => {
  const option = buildChartOption({
    id: 'balance',
    option: {
      xAxis: { type: 'time' },
      yAxis: { type: 'value' },
      series: [
        {
          type: 'line',
          name: '预测期末现金+股票',
          data: [{ value: ['2026-08-31', 119159], monthlyIncome: 30834 }],
        },
      ],
    },
  }, 'light', 'zh-CN');

  const html = option.tooltip.formatter([
    {
      axisValueLabel: '2026-08-31',
      marker: '●',
      seriesName: '预测期末现金+股票',
      value: ['2026-08-31', 119159],
      data: { value: ['2026-08-31', 119159], monthlyIncome: 30834 },
    },
  ]);

  assert.match(html, /2026-08-31/);
  assert.match(html, /预测期末现金\+股票/);
  assert.match(html, /当月收入/);
  assert.match(html, /¥30834/);
});

test('breaststroke tooltip formats each session with swimming units in both languages', () => {
  for (const [language, names] of [
    ['zh-CN', ['距离 (m)', '配速 (min/100 m)', '心率 (bpm)']],
    ['en-US', ['Distance (m)', 'Pace (min/100 m)', 'Heart Rate (bpm)']],
  ]) {
    const option = buildChartOption({
      id: 'breaststroke',
      option: {
        xAxis: { type: 'category', data: ['2026-06-01 #1', '2026-06-01 #2'] },
        tooltip: { trigger: 'item' },
        series: ['距离 (m)', '配速 (min/100 m)', '心率 (bpm)'].map((name) => ({ name })),
      },
    }, 'light', language);
    const values = [500, 2.55, 143];
    const formatted = ['500 m', '2:33 /100 m', '143 bpm'];

    assert.equal(option.tooltip.trigger, 'item');
    const secondSession = language === 'en-US' ? 'Session 2' : '第 2 场';
    assert.equal(option.xAxis.axisLabel.formatter('2026-06-01 #2'), '2026-06-01\n' + secondSession);
    assert.ok(option.tooltip.formatter([{
      axisValueLabel: '2026-06-01 #2', seriesName: names[0], value: ['2026-06-01 #2', 500],
    }]).includes('2026-06-01 · ' + secondSession));
    assert.deepEqual(option.series.map(({ name }) => name), names);
    values.forEach((value, position) => {
      const html = option.tooltip.formatter({
        seriesName: option.series[position].name,
        value: ['2026-06-01', value],
      });
      assert.ok(html.includes('2026-06-01'));
      assert.ok(html.includes(`${names[position]}: ${formatted[position]}`));
      assert.ok(!html.includes('/km'));
    });
    const missingHeartRate = option.tooltip.formatter({
      seriesName: option.series[2].name,
      value: ['2026-06-02', null],
    });
    assert.ok(missingHeartRate.includes(`${names[2]}: --`));
    assert.ok(!missingHeartRate.includes('0 bpm'));
    const hrc = option.tooltip.formatter([
      { axisValueLabel: '2026-06-01', seriesName: 'HRC (m/beat)', value: ['2026-06-01', 0.25] },
    ]);
    assert.match(hrc, /0\.25 m\/beat/);
    assert.ok(option.tooltip.formatter({
      seriesName: 'HRC (m/beat)', value: ['2026-06-01', null],
    }).includes('HRC (m/beat): --'));
  }
});

test('running tooltip labels HRC in m/beat without changing pace or inventing missing values', () => {
  for (const language of ['zh-CN', 'en-US']) {
    const { tooltip } = buildChartOption({ id: 'running' }, 'dark', language);
    const point = (seriesName, value) => ({
      axisValueLabel: '2026-10-11', seriesName, value: ['2026-10-11', value],
    });
    const html = tooltip.formatter([point('配速 Pace (min/km)', 5.5), point('HRC (m/beat)', 1.279)]);
    assert.match(html, /5:30 \/km/);
    assert.match(html, /1\.279 m\/beat/);
    assert.match(tooltip.formatter([point('HRC (m/beat)', null)]), /HRC \(m\/beat\): --/);
  }
});
