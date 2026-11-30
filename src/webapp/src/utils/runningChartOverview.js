const HRC_LABEL = 'HRC (m/beat)';
const HRC_COLOR = '#B07AA1'; // Same series color as the breaststroke chart.
const FORM_SUMMARY_LABELS = new Set(['平均步频', '平均步幅', 'Average Cadence', 'Average Stride']);

export function buildRunningOverview(running, hrc, form) {
  const base = running?.option;
  const runningSummary = Array.isArray(running?.summary) ? running.summary : [];
  const formSummary = running && !running.empty && Array.isArray(form?.summary)
    ? form.summary.filter((item) => FORM_SUMMARY_LABELS.has(item?.label)
      && !runningSummary.some((summaryItem) => summaryItem?.label === item.label))
    : [];
  const rawHrc = hrc?.option?.series?.[0];
  const hrcAxis = hrc?.option?.yAxis?.[rawHrc?.yAxisIndex ?? 0];
  if (base?.xAxis?.type !== 'time' || !Array.isArray(base.yAxis) || base.yAxis.length !== 3
    || !Array.isArray(base.series) || !base.series.length || hrc?.option?.xAxis?.type !== 'time'
    || rawHrc?.name !== HRC_LABEL || !Array.isArray(rawHrc.data)
    || !rawHrc.data.some((point) => Number.isFinite(point?.[1]) && point[1] > 0)
    || hrcAxis?.type !== 'value') {
    return formSummary.length ? { ...running, summary: [...runningSummary, ...formSummary] } : running;
  }

  const latestHrc = Array.isArray(hrc.summary)
    ? hrc.summary.find((item) => item?.label === '最新 HRC' || item?.label === 'Latest HRC')
    : undefined;
  const chartGrid = { ...base.grid, left: Math.max(base.grid?.left ?? 0, 108) };
  const yAxis = [
    ...base.yAxis.map((axis, index) => index === 0 ? axis : {
      ...axis,
      // Keep the two right-side titles readable even when their text is wider than the offset.
      nameGap: index === 2 ? 32 : 14,
      splitLine: { ...axis.splitLine, show: false },
    }),
    {
      ...hrcAxis,
      position: 'left',
      offset: 58,
      nameGap: 14,
      splitLine: { ...hrcAxis.splitLine, show: false },
    },
  ];

  return {
    ...running,
    description: '把配速、心率、距离和 HRC 放在同一时间轴上；跑姿和 HRC 的详细趋势可以在上方切换。',
    summary: [...runningSummary, ...(latestHrc ? [latestHrc] : []), ...formSummary],
    option: {
      ...base,
      grid: chartGrid,
      yAxis,
      series: [...base.series, {
        ...rawHrc,
        yAxisIndex: yAxis.length - 1,
        connectNulls: false,
        lineStyle: { ...rawHrc.lineStyle, color: HRC_COLOR, type: 'dashed', width: 2.5 },
        itemStyle: { ...rawHrc.itemStyle, color: HRC_COLOR },
      }],
      media: [
        {
          query: { maxWidth: 620 },
          option: {
            grid: { left: 54, right: 60 },
            // Keep all four time series. Their legend and tooltip still show
            // distance and HRC units when the outer scale labels are hidden.
            yAxis: [{}, {}, { show: false }, { show: false }],
          },
        },
        {
          option: {
            grid: { left: chartGrid.left, right: chartGrid.right },
            yAxis: [{}, {}, { show: true }, { show: true }],
          },
        },
      ],
    },
  };
}
