import test from 'node:test';
import assert from 'node:assert/strict';
import * as echarts from 'echarts';

import { buildChartOption } from './plotFormatters.js';
import { buildRunningOverview } from './runningChartOverview.js';

const dates = ['2026-10-01', '2026-10-09', '2026-10-11'];
const base = {
  id: 'running',
  summary: [{ label: '最新配速', value: '5:20 /km' }],
  option: {
    grid: { left: 56, right: 108, top: 72, containLabel: true },
    xAxis: { type: 'time' },
    dataZoom: [{ type: 'inside', start: 10, end: 100 }],
    yAxis: [
      { type: 'value', name: '配速 (min/km)', inverse: true },
      { type: 'value', name: '心率 (bpm)', position: 'right' },
      { type: 'value', name: '距离 (km)', position: 'right', offset: 64 },
    ],
    series: [
      { type: 'line', name: '配速 Pace (min/km)', data: [[dates[0], 5.33]] },
      { type: 'line', name: '心率 Heart Rate (bpm)', yAxisIndex: 1, data: [[dates[0], 152]] },
      { type: 'line', name: '距离 Distance (km)', yAxisIndex: 2, data: [[dates[0], 9.1]] },
    ],
  },
};
const details = {
  id: 'running-hrc',
  summary: [
    { label: '最新 HRC', value: '1.279 m/beat' },
    { label: '最佳 HRC', value: '1.279 m/beat' },
  ],
  option: {
    xAxis: { type: 'time' },
    yAxis: [{ type: 'value', name: 'HRC (m/beat)', scale: true }],
    series: [
      { type: 'line', name: 'HRC (m/beat)', data: [[dates[0], 1.231], [dates[1], null], [dates[2], 1.279]] },
      { type: 'line', name: 'Rolling HRC (5)', data: [[dates[0], 1.123], [dates[2], 1.23]] },
    ],
  },
};

test('overview adds only the measured HRC line and latest HRC summary without changing the source DTOs', () => {
  const before = structuredClone({ base, details });
  const overview = buildRunningOverview(base, details);

  assert.equal(overview.id, 'running');
  assert.deepEqual(overview.option.xAxis, base.option.xAxis);
  assert.deepEqual(overview.option.dataZoom, base.option.dataZoom);
  assert.deepEqual(overview.option.series.slice(0, 3), base.option.series);
  assert.deepEqual(overview.summary.slice(1), [details.summary[0]]);

  const hrc = overview.option.series[3];
  assert.equal(hrc.name, 'HRC (m/beat)');
  assert.equal(hrc.yAxisIndex, 3);
  assert.ok(hrc.connectNulls === false);
  assert.equal(hrc.lineStyle.type, 'dashed');
  assert.deepEqual(hrc.data, details.option.series[0].data);
  assert.deepEqual({ base, details }, before);
});

test('missing or incompatible HRC does not change the running chart', () => {
  assert.equal(buildRunningOverview(base), base);
  assert.equal(buildRunningOverview(base, { option: null }), base);
  assert.equal(buildRunningOverview({ ...base, option: null }, details).option, null);

  const missing = structuredClone(details);
  missing.option.series[0].data = [[dates[0], null], [dates[1], 0]];
  assert.equal(buildRunningOverview(base, missing), base);

  const misplaced = structuredClone(details);
  misplaced.option.xAxis.type = 'category';
  assert.equal(buildRunningOverview(base, misplaced), base);
});

test('overview keeps four scales for wide charts and hides only outer scales when narrow', () => {
  const option = buildChartOption(buildRunningOverview(base, details), 'light', 'en-US');
  assert.deepEqual(option.yAxis.map(({ position }) => position || 'left'), ['left', 'right', 'right', 'left']);
  assert.ok(option.yAxis[3].offset > 0);
  assert.equal(option.yAxis[3].axisLabel.formatter(1.279), '1.279');
  assert.deepEqual(option.media[0].option.yAxis.map(({ show }) => show), [undefined, undefined, false, false]);
  assert.deepEqual(option.media[1].option.yAxis.map(({ show }) => show), [undefined, undefined, true, true]);
  assert.equal(option.series.length, 4);
});

test('overview surfaces form summaries without adding axes, even without heart rate', () => {
  const form = { summary: [
    { label: '最近用时', value: '18:29' },
    { label: '平均步频', value: '170 spm' },
    { label: '平均步幅', value: '1.08 m' },
    { label: '计算/估算步幅', value: '2次' },
  ] };
  const overview = buildRunningOverview(base, undefined, form);
  assert.deepEqual(overview.summary, [...base.summary, ...form.summary.slice(1, 3)]);
  assert.equal(overview.option, base.option);
});

test('ECharts preserves the measured HRC line through compact layout and back', () => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 900, height: 500 });
  try {
    chart.setOption(buildChartOption(buildRunningOverview(base, details), 'light', 'en-US'));
    for (const [width, showOuterAxes] of [[900, true], [550, false], [900, true]]) {
      chart.resize({ width, height: 500 });
      const { yAxis, series } = chart.getOption();
      assert.deepEqual(yAxis.map(({ show }) => show), [true, true, showOuterAxes, showOuterAxes]);
      assert.equal(series.length, 4);
      assert.deepEqual(series[3].data, details.option.series[0].data);
      assert.match(chart.renderToSVGString(), /stroke="#b07aa1"/i);
    }
  } finally {
    chart.dispose();
  }
});
