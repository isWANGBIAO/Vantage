import { createContext } from 'react';
import automationLimits from './automationLimits.cjs';

const { DEFAULT_FONT_SIZE_PERCENT, isValidFontSizePercent } = automationLimits;

export const CHINESE_FONT_FAMILIES = {
  'microsoft-yahei': '"Microsoft YaHei", "微软雅黑"',
  'noto-sans-sc': '"Noto Sans SC"',
  'microsoft-jhenghei': '"Microsoft JhengHei", "微軟正黑體"',
  'pingfang-sc': '"PingFang SC"',
};

export function getFontFamilies(value = 'microsoft-yahei', fontSizePercent = DEFAULT_FONT_SIZE_PERCENT) {
  const selected = Object.hasOwn(CHINESE_FONT_FAMILIES, value) ? CHINESE_FONT_FAMILIES[value] : CHINESE_FONT_FAMILIES['microsoft-yahei'];
  const chinese = `${selected}, "Microsoft YaHei", "微软雅黑", "PingFang SC"`;
  return {
    main: `Inter, "Segoe UI", ${chinese}, system-ui, -apple-system, sans-serif`,
    mono: `Consolas, ${chinese}, ui-monospace, monospace`,
    fontSizePercent: isValidFontSizePercent(fontSizePercent) ? fontSizePercent : DEFAULT_FONT_SIZE_PERCENT,
  };
}

export const FontFamilyContext = createContext(getFontFamilies());

// ECharts draws most text on canvas, so document rem units don't scale it.
// Only copy the style branches: never clone or walk a chart's data arrays.
export function withChartFont(option, fontFamily, fontSizePercent = 100) {
  if (!option) return option;
  const scale = (style, base = 12) => {
    const size = style?.fontSize ?? base;
    return fontSizePercent === 100 || !Number.isFinite(size)
      ? style : { ...style, fontSize: Math.round(size * fontSizePercent / 100) };
  };
  const text = (style, base) => ({ ...scale(style, base), fontFamily });
  const next = { ...option, textStyle: text(option.textStyle) };
  const map = (key, update) => {
    const value = option[key];
    if (value) next[key] = Array.isArray(value) ? value.map(item => item && update(item)) : update(value);
  };
  map('tooltip', item => ({ ...item, textStyle: text(item.textStyle, 14) }));
  if (fontSizePercent === 100) return next;

  const axis = item => ({
    ...item, axisLabel: scale(item.axisLabel), nameTextStyle: scale(item.nameTextStyle),
    ...(item.axisPointer?.label && { axisPointer: { ...item.axisPointer, label: scale(item.axisPointer.label) } }),
  });
  map('xAxis', axis);
  map('yAxis', axis);
  map('radar', item => ({ ...item, axisName: scale(item.axisName) }));
  map('legend', item => ({
    ...item, textStyle: scale(item.textStyle),
    ...(item.pageTextStyle && { pageTextStyle: scale(item.pageTextStyle) }),
  }));
  map('dataZoom', item => item.type === 'inside' ? item : { ...item, textStyle: scale(item.textStyle) });
  map('series', item => ({
    ...item,
    ...(item.label && { label: scale(item.label) }),
    ...(item.markLine?.label && { markLine: { ...item.markLine, label: scale(item.markLine.label) } }),
  }));
  return next;
}
