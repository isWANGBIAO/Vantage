import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getFontFamilies, withChartFont, CHINESE_FONT_FAMILIES } from './fontFamily.js';
import { preservePlotZoom } from './plotsAutoUpdate.js';

test('Chinese fonts are explicit before all language-sensitive generic families', () => {
  for (const id of Object.keys(CHINESE_FONT_FAMILIES)) {
    const fonts = getFontFamilies(id);
    assert.ok(fonts.main.indexOf(CHINESE_FONT_FAMILIES[id]) < fonts.main.indexOf('system-ui'));
    assert.ok(fonts.mono.indexOf(CHINESE_FONT_FAMILIES[id]) < fonts.mono.indexOf('ui-monospace'));
  }
  assert.deepEqual(getFontFamilies('invalid'), getFontFamilies('microsoft-yahei'));
});

test('canvas and HTML chart tooltips use the selected font without mutating source data', () => {
  const option = { textStyle: { color: 'red' }, tooltip: { textStyle: { color: 'blue' } }, series: [] };
  const next = withChartFont(option, getFontFamilies().main);
  assert.equal(next.textStyle.fontFamily, getFontFamilies().main);
  assert.equal(next.tooltip.textStyle.fontFamily, getFontFamilies().main);
  assert.equal(next.tooltip.textStyle.color, 'blue');
  assert.equal(option.textStyle.fontFamily, undefined);
  assert.equal(Object.hasOwn(withChartFont({}, 'demo'), 'tooltip'), false);
  assert.equal(withChartFont({ tooltip: [{}] }, 'demo').tooltip[0].textStyle.fontFamily, 'demo');
});

test('font preference is hydrated from shared settings and applied to CSS and chart context', () => {
  const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
  const chart = readFileSync(new URL('./echarts.js', import.meta.url), 'utf8');
  assert.match(app, /nextState.settings\?\.chineseFontFamily/);
  assert.match(app, /FontFamilyContext.Provider value=\{fontFamilies\}/);
  assert.match(app, /setProperty\('--font-main', fontFamilies.main\)/);
  assert.match(css, /--font-main:[^;]*Microsoft YaHei[^;]*system-ui/);
  assert.match(css, /button, input, select, textarea\s*\{\s*font-family: inherit/);
  assert.match(chart, /useContext\(FontFamilyContext\)/);
  assert.match(chart, /withChartFont\(props.option, main, fontSizePercent\)/);
});

test('font size is a bounded integer percentage and defaults to the original typography', () => {
  for (const value of [85, 100, 125, 150]) assert.equal(getFontFamilies(undefined, value).fontSizePercent, value);
  for (const value of [undefined, 84, 151, 100.2, '130', NaN, Infinity, null]) {
    assert.equal(getFontFamilies(undefined, value).fontSizePercent, 100);
  }
});

test('canvas text follows the same percentage without scaling data, positions, or formatter callbacks', () => {
  const formatter = value => String(value);
  const data = Object.freeze([[1, 2], [3, 4]]);
  const option = {
    tooltip: [{ formatter }], legend: [{ textStyle: { fontSize: 10 }, pageTextStyle: {} }],
    xAxis: { axisLabel: { fontSize: 10, formatter }, axisPointer: { label: { padding: 4 } } },
    yAxis: [{}, { nameTextStyle: { fontSize: 14 } }],
    series: [{ data, label: { fontSize: 12 }, markLine: { label: { fontSize: 10 }, data } }],
    dataZoom: [{ type: 'inside', start: 10, end: 49 }, { type: 'slider', startValue: 7, endValue: 40 }],
    radar: { axisName: { fontSize: 12 } },
  };
  const result = withChartFont(option, 'font', 150);
  assert.equal(result.textStyle.fontSize, 18);
  assert.equal(result.tooltip[0].textStyle.fontSize, 21);
  assert.equal(result.tooltip[0].formatter, formatter);
  assert.equal(result.legend[0].textStyle.fontSize, 15);
  assert.equal(result.legend[0].pageTextStyle.fontSize, 18);
  assert.equal(result.xAxis.axisLabel.fontSize, 15);
  assert.equal(result.xAxis.axisLabel.formatter, formatter);
  assert.deepEqual(result.xAxis.axisPointer.label, { padding: 4, fontSize: 18 });
  assert.equal(result.yAxis[0].axisLabel.fontSize, 18);
  assert.equal(result.yAxis[1].nameTextStyle.fontSize, 21);
  assert.equal(result.series[0].label.fontSize, 18);
  assert.equal(result.series[0].markLine.label.fontSize, 15);
  assert.equal(result.series[0].markLine.data, data);
  assert.equal(result.series[0].data, data);
  assert.equal(result.radar.axisName.fontSize, 18);
  assert.equal(result.dataZoom[0], option.dataZoom[0]);
  assert.deepEqual(result.dataZoom[1], { ...option.dataZoom[1], textStyle: { fontSize: 18 } });
  assert.equal(withChartFont(option, 'font', 85).xAxis.axisLabel.fontSize, 9);
  assert.equal(withChartFont(option, 'font', 100).xAxis, option.xAxis);
  assert.equal(option.xAxis.axisLabel.fontSize, 10);
});

test('ECharts renders resized text and retains the current zoom when reverting to 100%', async (t) => {
  const { init } = await import('echarts');
  const chart = init(null, null, { renderer: 'svg', ssr: true, width: 960, height: 480 });
  t.after(() => chart.dispose());
  const base = {
    animation: false, legend: {}, dataZoom: [{ type: 'inside' }],
    xAxis: { type: 'category', data: ['a', 'b', 'c', 'd', 'e'] }, yAxis: {},
    series: [{ name: 'Bedtime', type: 'line', data: [1, 2, 3, 4, 5] }],
  };
  chart.setOption(base);
  chart.dispatchAction({ type: 'dataZoom', start: 30, end: 65 });
  for (const [percent, pixels] of [[85, 10], [125, 15], [150, 18], [100, 12]]) {
    const saved = preservePlotZoom(base, chart.getOption().dataZoom);
    chart.setOption(withChartFont(saved, 'sans-serif', percent), { notMerge: true });
    const { start, end } = chart.getOption().dataZoom[0];
    assert.deepEqual([start, end], [30, 65]);
    assert.match(chart.renderToSVGString(), new RegExp(`font-size:${pixels}px[^>]*>Bedtime<`));
  }
});
