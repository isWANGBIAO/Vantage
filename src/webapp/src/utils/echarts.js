import { createElement, useContext, useMemo } from 'react';
import { FontFamilyContext, withChartFont } from './fontFamily.js';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  ToolboxComponent,
  DataZoomComponent,
  RadarComponent,
  MarkLineComponent,
} from 'echarts/components';
import {
  LineChart,
  BarChart,
  ScatterChart,
  RadarChart,
  CustomChart,
} from 'echarts/charts';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  GridComponent,
  TooltipComponent,
  LegendComponent,
  ToolboxComponent,
  DataZoomComponent,
  RadarComponent,
  MarkLineComponent,
  LineChart,
  BarChart,
  ScatterChart,
  RadarChart,
  CustomChart,
  CanvasRenderer,
]);

export { echarts };

// Keep formatter functions and the data/series identities intact. ECharts
// applies className only to its HTML layer, not to canvas tooltips.
function withPopover(tooltip) {
  if (!tooltip || tooltip.renderMode === 'richText') return tooltip;
  return {
    confine: true,
    ...tooltip,
    className: [tooltip.className, 'vantage-chart-tooltip'].filter(Boolean).join(' '),
    transitionDuration: 0,
  };
}

export default function ReactECharts(props) {
  const { main, fontSizePercent } = useContext(FontFamilyContext);
  const option = useMemo(() => {
    const chart = withChartFont(props.option, main, fontSizePercent);
    if (!chart?.tooltip) return chart;
    const tooltip = Array.isArray(chart.tooltip) ? chart.tooltip.map(withPopover) : withPopover(chart.tooltip);
    return { ...chart, tooltip };
  }, [props.option, main, fontSizePercent]);
  return createElement(ReactEChartsCore, {
    echarts,
    ...props,
    option,
  });
}
