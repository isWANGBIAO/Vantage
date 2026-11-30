import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactECharts from '../utils/echarts.js';
import { buildSleepAverageOption, selectSleepAverageGranularity } from '../utils/sleepAverageOptions.js';
import { createSleepChartPreference, DEFAULT_SLEEP_CHART_MODE, SLEEP_CHART_MODES } from '../utils/sleepChartPreference.js';
import { readSleepChartMode, writeSleepChartMode } from '../utils/sleepChartPreferenceApi.js';
import './SleepAverageChart.css';

const COPY = {
  zh: {
    label: '显示方式', total: '历史平均', segments: '分段平均', monthly: '平均折线', rolling: '30日趋势',
    loading: '正在读取上次选择，仍可切换图表。', saving: '正在保存图表偏好…',
    retryLoad: '重试读取', retrySave: '重试保存',
    readError: '未能读取上次选择。仍可切换图表。',
    saveError: '尚未保存偏好，图表仍保留当前选择。',
    note: '每日记录一直保留；虚线为全部历史平均。分段均值按完整周／月／季度／年计算，周一至周日为一周，不随平移截断；记录不足留空，未完整统计段使用虚线。30日趋势始终固定30天。',
    granularity: { week: '当前按周统计 · 至少4天', month: '当前按月统计 · 至少7天', quarter: '当前按季度统计 · 至少21天', year: '当前按年统计 · 至少84天' },
  },
  en: {
    label: 'Display mode', total: 'Historical mean', segments: 'Grouped means', monthly: 'Mean line', rolling: '30-day trend',
    loading: 'Loading the last choice. You can still change the chart.', saving: 'Saving chart preference…',
    retryLoad: 'Retry loading', retrySave: 'Retry saving',
    readError: 'Could not load the last choice. You can still change the chart.',
    saveError: 'Preference not saved. The chart still shows your current choice.',
    note: 'Daily records remain visible; dashed references use all history. Grouped means use full weeks/months/quarters/years, with Monday–Sunday weeks, not clipped panning windows. Insufficient records stay blank; partial periods are dashed. The 30-day trend always keeps its fixed 30-day window.',
    granularity: { week: 'Grouped by week · 4 days minimum', month: 'Grouped by month · 7 days minimum', quarter: 'Grouped by quarter · 21 days minimum', year: 'Grouped by year · 84 days minimum' },
  },
};

export default function SleepAverageChart({ baseOption, language, themeTokens, height }) {
  const copy = COPY[String(language).toLowerCase().startsWith('en') ? 'en' : 'zh'];
  const [{ mode, phase, failure }, setPreference] = useState({
    mode: DEFAULT_SLEEP_CHART_MODE, phase: 'loading', failure: null,
  });
  const preferenceRef = useRef(null);
  const [, setZoomRevision] = useState(0);
  const chartRef = useRef(null);
  const zoomRef = useRef(null);
  const zoomSourceRef = useRef(null);
  const savedZoom = zoomRef.current?.[0];
  // Native value bounds belong to the source option that produced them. A data
  // refresh/theme rebuild restores percentages first, so do not reuse old dates.
  const groupingZoom = savedZoom ? zoomSourceRef.current === baseOption ? savedZoom
    : { start: savedZoom.start, end: savedZoom.end } : baseOption.dataZoom?.[0];
  const granularity = selectSleepAverageGranularity(baseOption, groupingZoom);
  const granularityRef = useRef(granularity);

  useEffect(() => { granularityRef.current = granularity; }, [granularity]);

  useEffect(() => {
    const preference = createSleepChartPreference({
      loadMode: readSleepChartMode, saveMode: writeSleepChartMode, onState: setPreference,
    });
    preferenceRef.current = preference;
    void preference.load();
    return () => {
      preferenceRef.current = null;
      preference.dispose();
    };
  }, []);

  const captureZoom = useCallback(() => {
    const zoom = chartRef.current?.getEchartsInstance().getOption().dataZoom;
    if (!Array.isArray(zoom)) return;
    zoomRef.current = zoom.map((item) => ({ start: item.start, end: item.end,
      startValue: item.startValue, endValue: item.endValue }));
    zoomSourceRef.current = baseOption;
    const next = selectSleepAverageGranularity(baseOption, zoomRef.current[0]);
    // Only crossing a grouping threshold rebuilds overlays. Ordinary dragging
    // must not repeatedly reset ECharts or create a zoom/re-render feedback loop.
    if (next !== granularityRef.current) {
      granularityRef.current = next;
      setZoomRevision((value) => value + 1);
    }
  }, [baseOption]);
  const events = useMemo(() => ({ datazoom: captureZoom }), [captureZoom]);
  const option = useMemo(() => {
    const next = buildSleepAverageOption(baseOption, mode, language, granularity);
    if (!zoomRef.current || !Array.isArray(next.dataZoom)) return next;
    return { ...next, dataZoom: next.dataZoom.map((item, index) => {
      const saved = zoomRef.current[index] || zoomRef.current[0];
      if (!saved || !Number.isFinite(saved.start) || !Number.isFinite(saved.end)) return item;
      const { startValue: _startValue, endValue: _endValue, ...rest } = item;
      return { ...rest, start: saved.start, end: saved.end };
    }) };
  }, [baseOption, mode, language, granularity]);

  const selectMode = (nextMode) => {
    if (nextMode !== mode) captureZoom();
    preferenceRef.current?.select(nextMode);
  };

  return (
    <div className="sleep-average-chart" data-mode={mode} data-granularity={granularity} data-preference-state={phase}
      data-zoom-start={option.dataZoom?.[0]?.start}
      data-zoom-end={option.dataZoom?.[0]?.end} style={{ '--sleep-control-bg': themeTokens.navChipBackground,
      '--sleep-control-text': themeTokens.cardText, '--sleep-control-active-bg': themeTokens.refreshButtonBackground,
      '--sleep-control-active-text': themeTokens.refreshButtonText, '--sleep-control-border': themeTokens.cardBorder }}>
      <div className="sleep-average-modes" role="group" aria-label={copy.label}>
        {SLEEP_CHART_MODES.map((value) => <button key={value} type="button" data-sleep-mode={value}
          aria-pressed={mode === value} onClick={() => selectMode(value)}>{copy[value]}</button>)}
      </div>
      {(mode === 'segments' || mode === 'monthly') ? <div className="sleep-average-granularity" role="status">
        {copy.granularity[granularity]}
      </div> : null}
      <ReactECharts ref={chartRef} option={option} notMerge lazyUpdate onEvents={events}
        style={{ width: '100%', height }} />
      <div className="sleep-average-status" role="status">
        {failure === 'load' ? <><span>{copy.readError}</span><button type="button" data-sleep-preference-action="load"
          onClick={() => preferenceRef.current?.load()}>{copy.retryLoad}</button></>
          : failure === 'save' ? <><span>{copy.saveError}</span><button type="button" data-sleep-preference-action="save"
            onClick={() => preferenceRef.current?.retrySave()}>{copy.retrySave}</button></>
            : phase === 'loading' ? copy.loading : phase === 'saving' ? copy.saving : copy.note}
      </div>
    </div>
  );
}
