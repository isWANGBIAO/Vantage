import { getChartTheme } from './chartTheme.js';
import { localizePlotChart, localizePlotText } from './plotLocalization.js';

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function trimZeros(value) {
  return value.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
}

function formatNumber(value, precision = 1) {
  if (!isFiniteNumber(value)) {
    return '--';
  }

  if (Number.isInteger(value)) {
    return String(value);
  }

  return trimZeros(value.toFixed(precision));
}

function formatCurrency(value) {
  if (!isFiniteNumber(value)) {
    return '--';
  }

  return `¥${formatNumber(value, Math.abs(value) >= 100 ? 0 : 1)}`;
}

function isEnglishLanguage(language) {
  return String(language || '').toLowerCase().startsWith('en');
}

function formatDays(value, language = 'zh-CN') {
  if (!isFiniteNumber(value)) {
    return '--';
  }

  return isEnglishLanguage(language) ? `${formatNumber(value, 1)} days` : `${formatNumber(value, 1)} 天`;
}

function formatDurationHours(value, language = 'zh-CN') {
  if (!isFiniteNumber(value)) {
    return '--';
  }

  const totalMinutes = Math.round(value * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = Math.abs(totalMinutes % 60);

  if (hours > 0 && minutes > 0) {
    return isEnglishLanguage(language) ? `${hours} h ${minutes} min` : `${hours}小时${minutes}分钟`;
  }

  if (hours > 0) {
    return isEnglishLanguage(language) ? `${hours} h` : `${hours}小时`;
  }

  return isEnglishLanguage(language) ? `${minutes} min` : `${minutes}分钟`;
}

function formatPace(value, distanceUnit = 'km') {
  if (!isFiniteNumber(value)) {
    return '--';
  }

  const totalSeconds = Math.round(value * 60);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.abs(totalSeconds % 60);

  return `${minutes}:${String(seconds).padStart(2, '0')} /${distanceUnit}`;
}

function formatWrappedClockLabel(value) {
  if (!isFiniteNumber(value)) {
    return '--';
  }

  const totalMinutes = ((Math.round(value * 60) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatBySeriesName(seriesName, value, language = 'zh-CN') {
  const normalized = String(seriesName || '').toLowerCase();

  if (normalized.includes('体脂') || normalized.includes('body fat')) {
    return `${formatNumber(value, 1)}%`;
  }

  if (normalized.includes('体重') || normalized.includes('weight')) {
    return `${formatNumber(value, 1)} kg`;
  }

  if (normalized.includes('配速') || normalized.includes('pace')) {
    return formatPace(value, normalized.endsWith('(min/100 m)') ? '100 m' : 'km');
  }

  if (normalized.includes('距离') || normalized.includes('distance')) {
    if (normalized.endsWith('(m)')) {
      return isFiniteNumber(value) ? `${formatNumber(value, 2)} m` : '--';
    }
    return `${formatNumber(value, 2)} km`;
  }

  if (normalized.includes('hrc')) {
    return isFiniteNumber(value) ? `${formatNumber(value, 3)} m/beat` : '--';
  }

  if (normalized.includes('speed')) {
    return `${formatNumber(value, 1)} m/min`;
  }

  if (normalized.includes('sleep') || normalized.includes('screen') || normalized.includes('remaining')) {
    return formatDurationHours(value, language);
  }

  if (normalized.includes('duration')) {
    return `${formatNumber(value, 1)} min`;
  }

  if (normalized.includes('cadence')) {
    return `${formatNumber(value, 0)} spm`;
  }

  if (normalized.includes('stride')) {
    return `${formatNumber(value, 2)} m`;
  }

  if (normalized.includes('心率') || normalized.includes('heart')) {
    return isFiniteNumber(value) ? `${formatNumber(value, 0)} bpm` : '--';
  }

  if (
    normalized.includes('余额') ||
    normalized.includes('收入') ||
    normalized.includes('支出') ||
    normalized.includes('balance') ||
    normalized.includes('expense') ||
    normalized.includes('income')
  ) {
    return formatCurrency(value);
  }

  if (normalized.includes('间隔') || normalized.includes('频率') || normalized.includes('周期')) {
    return formatDays(value, language);
  }

  if (normalized.includes('入睡') || normalized.includes('起床') || normalized.includes('作息')) {
    return formatWrappedClockLabel(value);
  }

  if (
    normalized.includes('睡眠') ||
    normalized.includes('屏幕') ||
    normalized.includes('剩余') ||
    normalized.includes('时长') ||
    normalized.includes('hour')
  ) {
    return formatDurationHours(value, language);
  }

  return formatNumber(value, 2);
}

function tooltipHeader(point) {
  return point?.axisValueLabel || point?.name || point?.value?.[0] || '';
}

function buildTooltipRows(params, formatter, language = 'zh-CN') {
  return params
    .map((param) => {
      const marker = param.marker || '•';
      const seriesName = localizePlotText(param.seriesName || '', language);
      const rawValue = Array.isArray(param.value) ? param.value[param.value.length - 1] : param.value;
      const value = formatter(seriesName, rawValue, language);
      return `${marker} ${seriesName}: ${value}`;
    })
    .join('<br/>');
}

function formatSwimSlot(label, language, multiline = false) {
  const match = /^(\d{4}-\d{2}-\d{2}) #(\d+)$/.exec(String(label));
  if (!match) return label;
  const [, day, index] = match;
  const session = isEnglishLanguage(language) ? 'Session ' + index : '第 ' + index + ' 场';
  return day + (multiline ? '\n' : ' · ') + session;
}

function genericTooltipFormatter(params, language = 'zh-CN', formatHeader = (header) => header) {
  const points = Array.isArray(params) ? params : [params];
  if (!points.length) {
    return '';
  }

  const header = formatHeader(tooltipHeader(points[0]));
  const rows = buildTooltipRows(points, formatBySeriesName, language);
  return header ? `${header}<br/>${rows}` : rows;
}

function getPointMonthlyIncome(point) {
  const source = point?.data;
  if (!source || Array.isArray(source) || typeof source !== 'object') {
    return null;
  }

  const value = source.monthlyIncome ?? source.monthly_income ?? source.periodIncome ?? source.period_income;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function balanceTooltipFormatter(params, language = 'zh-CN') {
  const points = Array.isArray(params) ? params : [params];
  if (!points.length) {
    return '';
  }

  const header = tooltipHeader(points[0]);
  const rows = points
    .flatMap((param) => {
      const marker = param.marker || '•';
      const seriesName = localizePlotText(param.seriesName || '', language);
      const rawValue = Array.isArray(param.value) ? param.value[param.value.length - 1] : param.value;
      // Both series are lines, but only spending is a whole booking month's amount.
      const isMonthlySpending = param.seriesId === 'monthly-spending' || seriesName === localizePlotText('月消费', language);
      const bookingMonth = isMonthlySpending && Array.isArray(param.value)
        ? /^(\d{4}-\d{2})-\d{2}(?:$|T)/.exec(String(param.value[0]))?.[1] : null;
      const label = bookingMonth ? `${seriesName} (${bookingMonth})` : seriesName;
      const output = [`${marker} ${label}: ${formatCurrency(rawValue)}`];
      const monthlyIncome = getPointMonthlyIncome(param);

      if (monthlyIncome !== null) {
        output.push(`${marker} ${localizePlotText('当月收入', language)}: ${formatCurrency(monthlyIncome)}`);
      }

      return output;
    })
    .join('<br/>');

  return header ? `${header}<br/>${rows}` : rows;
}

function weightBodyfatFormatter(params, language = 'zh-CN') {
  const points = Array.isArray(params) ? params : [params];
  if (!points.length) {
    return '';
  }

  const header = tooltipHeader(points[0]);
  const rows = buildTooltipRows(points, (seriesName, value) => {
    if (String(seriesName).includes('体脂') || String(seriesName).toLowerCase().includes('body fat')) {
      return `${formatNumber(value, 1)}%`;
    }

    return `${formatNumber(value, 1)} kg`;
  }, language);

  return `${header}<br/>${rows}`;
}

function runningFormatter(params, language = 'zh-CN') {
  const points = Array.isArray(params) ? params : [params];
  if (!points.length) {
    return '';
  }

  const header = tooltipHeader(points[0]);
  const rows = buildTooltipRows(points, (seriesName, value) => {
    const text = String(seriesName).toLowerCase();
    if (String(seriesName).includes('配速') || text.includes('pace')) {
      return formatPace(value);
    }

    if (String(seriesName).includes('距离') || text.includes('distance')) {
      return `${formatNumber(value, 2)} km`;
    }

    if (String(seriesName).includes('心率') || text.includes('heart rate')) {
      return `${formatNumber(value, 0)} bpm`;
    }

    if (text.includes('hrc')) return formatBySeriesName(seriesName, value, language);

    return formatNumber(value, 2);
  }, language);

  return `${header}<br/>${rows}`;
}

function sleepScheduleFormatter(params) {
  const points = Array.isArray(params) ? params : [params];
  if (!points.length) {
    return '';
  }

  const header = tooltipHeader(points[0]);
  const rows = buildTooltipRows(points, (_seriesName, value) => formatWrappedClockLabel(value));
  return `${header}<br/>${rows}`;
}

function radarFormatter(params, language = 'zh-CN') {
  const points = Array.isArray(params) ? params : [params];
  if (!points.length) {
    return '';
  }

  const point = points[0];
  const labels = Array.isArray(point?.dimensionNames) ? point.dimensionNames : [];
  const values = Array.isArray(point?.value) ? point.value : [];
  const rows = labels
    .map((label, index) => `${localizePlotText(label, language)}: ${formatNumber(values[index], 1)}`)
    .join('<br/>');

  return `${localizePlotText(point.seriesName || '目标雷达', language)}<br/>${rows}`;
}

function createTooltipFormatter(chartId, language = 'zh-CN') {
  switch (chartId) {
    case 'weight-bodyfat':
      return (params) => weightBodyfatFormatter(params, language);
    case 'sleep-schedule':
      return sleepScheduleFormatter;
    case 'running':
      return (params) => runningFormatter(params, language);
    case 'breaststroke':
      return (params) => genericTooltipFormatter(params, language, (header) => formatSwimSlot(header, language));
    case 'balance':
      return (params) => balanceTooltipFormatter(params, language);
    case 'radar-goal':
      return (params) => radarFormatter(params, language);
    default:
      return (params) => genericTooltipFormatter(params, language);
  }
}

function mergeAxis(axis, themeTokens, fallbackType = 'value') {
  if (Array.isArray(axis)) {
    return axis.map((item) => mergeAxis(item, themeTokens, fallbackType));
  }

  const input = axis || {};
  const axisLine = input.axisLine || {};
  const axisTick = input.axisTick || {};
  const axisLabel = input.axisLabel || {};
  const splitLine = input.splitLine || {};
  const splitArea = input.splitArea || {};
  const axisPointer = input.axisPointer || {};
  const nameTextStyle = input.nameTextStyle || {};
  const type = input.type || fallbackType;

  return {
    ...input,
    type,
    axisLine: {
      show: false,
      ...axisLine,
    },
    axisTick: {
      show: false,
      ...axisTick,
    },
    axisLabel: {
      color: themeTokens.axisColor,
      fontSize: 11,
      margin: 12,
      hideOverlap: true,
      ...axisLabel,
    },
    splitLine: {
      show: type === 'value',
      ...splitLine,
      lineStyle: {
        color: themeTokens.gridColor,
        width: 1,
        type: 'dashed',
        ...(splitLine.lineStyle || {}),
      },
    },
    splitArea: {
      show: false,
      ...splitArea,
    },
    axisPointer: {
      ...axisPointer,
      label: {
        color: '#f3f7f5',
        backgroundColor: themeTokens.pointerBg,
        padding: [6, 8],
        borderRadius: 8,
        ...(axisPointer.label || {}),
      },
      lineStyle: {
        color: themeTokens.pointerLine,
        width: 1,
        ...(axisPointer.lineStyle || {}),
      },
    },
    nameTextStyle: {
      color: themeTokens.axisColor,
      fontSize: 11,
      ...nameTextStyle,
    },
  };
}

function mergeLegend(legend, themeTokens) {
  if (Array.isArray(legend)) {
    return legend.map((item) => mergeLegend(item, themeTokens));
  }

  const input = legend || {};
  const textStyle = input.textStyle || {};

  return {
    icon: 'roundRect',
    itemWidth: 10,
    itemHeight: 10,
    itemGap: 18,
    top: 10,
    ...input,
    textStyle: {
      color: themeTokens.axisColor,
      fontSize: 11,
      ...textStyle,
    },
  };
}

function mergeGrid(grid) {
  if (Array.isArray(grid)) {
    return grid.map((item) => mergeGrid(item));
  }

  return {
    top: 74,
    right: 28,
    bottom: 54,
    left: 58,
    containLabel: false,
    ...(grid || {}),
  };
}

function mergeDataZoom(dataZoom, themeTokens) {
  if (!dataZoom) {
    return undefined;
  }

  const list = Array.isArray(dataZoom) ? dataZoom : [dataZoom];
  return list.map((item) => {
    const handleStyle = item.handleStyle || {};
    const textStyle = item.textStyle || {};
    const dataBackground = item.dataBackground || {};
    const fillerColor = item.fillerColor || 'rgba(70, 161, 125, 0.14)';

    return {
      ...item,
      borderColor: themeTokens.dataZoomBorder,
      backgroundColor: themeTokens.dataZoomBackground,
      fillerColor,
      handleIcon:
        'path://M8.2,13.1V2.9h1.6v10.2H8.2z M14.2,13.1V2.9h1.6v10.2H14.2z',
      handleSize: '90%',
      handleStyle: {
        color: themeTokens.dataZoomHandle,
        borderColor: themeTokens.dataZoomHandleBorder,
        shadowBlur: 10,
        shadowColor: themeTokens.dataZoomHandleShadow,
        ...handleStyle,
      },
      textStyle: {
        color: themeTokens.axisColor,
        ...textStyle,
      },
      dataBackground: {
        ...dataBackground,
        lineStyle: {
          color: themeTokens.dataBackgroundLine,
          ...(dataBackground.lineStyle || {}),
        },
        areaStyle: {
          color: themeTokens.dataBackgroundArea,
          ...(dataBackground.areaStyle || {}),
        },
      },
    };
  });
}

function mergeSeries(series, chartId, themeTokens) {
  if (!Array.isArray(series)) {
    return [];
  }

  return series.map((item) => {
    const input = item || {};
    const type = input.type || 'line';
    const lineStyle = input.lineStyle || {};
    const itemStyle = input.itemStyle || {};
    const areaStyle = input.areaStyle || {};
    const emphasis = input.emphasis || {};

    if (type === 'bar') {
      return {
        ...input,
        barMaxWidth: input.barMaxWidth || 32,
        itemStyle: {
          borderRadius: [10, 10, 3, 3],
          ...itemStyle,
        },
        emphasis: {
          focus: 'series',
          ...emphasis,
        },
      };
    }

    if (type === 'scatter') {
      return {
        ...input,
        symbolSize: input.symbolSize || 10,
        itemStyle: {
          opacity: itemStyle.opacity ?? 0.9,
          borderWidth: itemStyle.borderWidth ?? 1,
          borderColor: itemStyle.borderColor || themeTokens.scatterBorderColor,
          ...itemStyle,
        },
        emphasis: {
          focus: 'series',
          scale: true,
          ...emphasis,
        },
      };
    }

    if (type === 'radar') {
      return {
        ...input,
        symbol: input.symbol || 'circle',
        symbolSize: input.symbolSize || 7,
        lineStyle: {
          width: 2,
          ...lineStyle,
        },
        areaStyle: {
          opacity: areaStyle.opacity ?? 0.12,
          ...areaStyle,
        },
      };
    }

    return {
      ...input,
      smooth: input.smooth ?? true,
      showSymbol: input.showSymbol ?? false,
      symbol: input.symbol || 'circle',
      symbolSize: input.symbolSize || 6,
      lineStyle: {
        width: 3,
        cap: 'round',
        join: 'round',
        shadowBlur: 10,
        shadowColor: themeTokens.lineShadow,
        ...lineStyle,
      },
      itemStyle: {
        borderWidth: itemStyle.borderWidth ?? 1,
        borderColor: itemStyle.borderColor || themeTokens.seriesBorderColor,
        ...itemStyle,
      },
      areaStyle:
        chartId === 'weight-bodyfat' || chartId === 'balance'
          ? {
              opacity: areaStyle.opacity ?? 0.06,
              ...areaStyle,
            }
          : input.areaStyle,
      emphasis: {
        focus: 'series',
        ...emphasis,
      },
    };
  });
}

function applySleepScheduleAxisFormatting(axis) {
  if (Array.isArray(axis)) {
    return axis.map((item) => applySleepScheduleAxisFormatting(item));
  }

  if (!axis) {
    return axis;
  }

  return {
    ...axis,
    min: axis.min ?? 12,
    max: axis.max ?? 36,
    interval: axis.interval ?? 2,
    axisLabel: {
      ...(axis.axisLabel || {}),
      formatter: (value) => formatWrappedClockLabel(value),
    },
  };
}

export function formatSummaryValue(summary, language = 'zh-CN') {
  if (summary == null) {
    return '--';
  }

  if (typeof summary === 'string') {
    return localizePlotText(summary, language);
  }

  if (typeof summary === 'number') {
    return formatNumber(summary, 1);
  }

  if (summary.text) {
    return localizePlotText(summary.text, language);
  }

  const value = summary.value;
  const unit = localizePlotText(summary.unit || summary.suffix || '', language);
  const precision = summary.precision ?? 1;
  const type = summary.type || '';

  if (value == null || value === '') {
    return '--';
  }

  if (type === 'currency' || unit === '¥' || unit === '元') {
    return formatCurrency(Number(value));
  }

  if (type === 'days' || unit === '天' || unit === 'days') {
    return formatDays(Number(value), language);
  }

  if (type === 'duration' || unit === '小时' || unit === 'Hours') {
    return formatDurationHours(Number(value), language);
  }

  if (type === 'pace') {
    return formatPace(Number(value));
  }

  if (type === 'clock') {
    return formatWrappedClockLabel(Number(value));
  }

  if (typeof value === 'number') {
    const formatted = formatNumber(value, precision);
    return unit ? `${formatted} ${unit}` : formatted;
  }

  const localizedValue = localizePlotText(value, language);
  return unit ? `${localizedValue} ${unit}` : String(localizedValue);
}

export function buildChartOption(chart, theme = 'dark', language = 'zh-CN') {
  const themeTokens = getChartTheme(theme);
  const localizedChart = localizePlotChart(chart, language);
  const source = localizedChart?.option || {};
  const tooltip = source.tooltip || {};
  const mergedXAxis = mergeAxis(source.xAxis, themeTokens, 'category');
  if (chart?.id === 'breaststroke' && mergedXAxis.type === 'category') {
    mergedXAxis.axisLabel.formatter = (value) => formatSwimSlot(value, language, true);
  }
  const mergedYAxisBase = mergeAxis(source.yAxis, themeTokens, 'value');
  let mergedYAxis = chart?.id === 'sleep-schedule' ? applySleepScheduleAxisFormatting(mergedYAxisBase) : mergedYAxisBase;
  if ((chart?.id === 'breaststroke' || chart?.id === 'running') && Array.isArray(mergedYAxis)) {
    mergedYAxis = mergedYAxis.map((axis) => {
      const isPace = chart?.id === 'breaststroke' && axis.name?.endsWith('(min/100 m)');
      const isHrc = axis.name === 'HRC (m/beat)';
      if (!isPace && !isHrc) return axis;
      return {
        ...axis,
        axisLabel: {
          ...axis.axisLabel,
          formatter: isPace
            ? (value) => formatPace(value, '100 m').split(' ')[0]
            : (value) => formatNumber(value, 3),
        },
      };
    });
  }

  return {
    ...source,
    backgroundColor: 'transparent',
    color: source.color || themeTokens.palette,
    animationDuration: source.animationDuration ?? 650,
    animationEasing: source.animationEasing || 'cubicOut',
    textStyle: {
      color: themeTokens.textColor,
      ...(source.textStyle || {}),
    },
    grid: mergeGrid(source.grid),
    legend: mergeLegend(source.legend, themeTokens),
    tooltip: {
      trigger: 'axis',
      backgroundColor: themeTokens.tooltipBackground,
      borderWidth: 0,
      padding: [12, 14],
      textStyle: {
        color: themeTokens.tooltipText,
        fontSize: 12,
      },
      extraCssText: `box-shadow: ${themeTokens.surfaceShadow}; border-radius: 16px;`,
      axisPointer: {
        type: 'line',
      },
      ...tooltip,
      formatter: createTooltipFormatter(chart?.id, language),
    },
    xAxis: mergedXAxis,
    yAxis: mergedYAxis,
    radar: source.radar
      ? {
          ...source.radar,
          axisName: {
            color: themeTokens.textColor,
            fontSize: 11,
            ...(source.radar.axisName || {}),
          },
          splitLine: {
            lineStyle: {
              color: themeTokens.radarSplitLine,
              ...(source.radar.splitLine?.lineStyle || {}),
            },
            ...(source.radar.splitLine || {}),
          },
          splitArea: {
            areaStyle: {
              color: themeTokens.radarSplitArea,
              ...(source.radar.splitArea?.areaStyle || {}),
            },
            ...(source.radar.splitArea || {}),
          },
        }
      : source.radar,
    dataZoom: mergeDataZoom(source.dataZoom, themeTokens),
    series: mergeSeries(source.series, chart?.id, themeTokens),
  };
}
