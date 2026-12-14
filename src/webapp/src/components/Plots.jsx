import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactECharts from '../utils/echarts.js';
import { AlertTriangle, LineChart, RefreshCw } from 'lucide-react';

import { fetchBackendJson } from '../utils/backendRequest';
import { buildChartOption, formatSummaryValue } from '../utils/plotFormatters';
import { getChartTheme } from '../utils/chartTheme.js';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import { localizePlotChart, localizePlotWarnings } from '../utils/plotLocalization.js';
import SleepAverageChart from './SleepAverageChart.jsx';
import { createPlotsUpdater, preservePlotZoom } from '../utils/plotsAutoUpdate.js';
import { buildRunningOverview } from '../utils/runningChartOverview.js';

const RUNNING_VIEWS = {
  running: 'overview',
  'running-form': 'form',
  'running-hrc': 'hrc',
};

const SECTION_DEFINITIONS = [
  {
    key: 'health',
    accent: '#46a17d',
    leadIds: ['sleep-schedule', 'weight-bodyfat', 'time-allocation'],
    supportIds: ['time-screen-remaining', 'time-averages', 'time-delta', 'radar-goal'],
  },
  {
    key: 'performance',
    accent: '#4f7cff',
    leadIds: ['running', 'breaststroke'],
    supportIds: ['hhh-frequency', 'hhh-interval'],
  },
];

function formatGeneratedAt(value, locale, t) {
  if (!value) {
    return t('plots.generated_none');
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString(locale, {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getWarningDetails(warning) {
  if (Array.isArray(warning?.details) && warning.details.length) {
    return warning.details;
  }

  if (Array.isArray(warning?.rows) && warning.rows.length) {
    return warning.rows;
  }

  if (warning?.detail) {
    return [warning.detail];
  }

  if (warning?.message) {
    return [warning.message];
  }

  return [];
}

function getWarningCharts(warning) {
  if (Array.isArray(warning?.charts)) {
    return warning.charts;
  }

  if (Array.isArray(warning?.chart_ids)) {
    return warning.chart_ids;
  }

  if (Array.isArray(warning?.affected_chart_ids)) {
    return warning.affected_chart_ids;
  }

  if (Array.isArray(warning?.affectedCharts)) {
    return warning.affectedCharts;
  }

  return [];
}

function buildSections(charts, t) {
  const chartMap = new Map(charts.map((chart) => [chart.id, chart]));
  const used = new Set();
  const sections = [];

  SECTION_DEFINITIONS.forEach((section) => {
    const leadCharts = section.leadIds.map((chartId) => chartMap.get(chartId)).filter(Boolean);
    const supportCharts = section.supportIds.map((chartId) => chartMap.get(chartId)).filter(Boolean);

    [...leadCharts, ...supportCharts].forEach((chart) => used.add(chart.id));

    if (leadCharts.length || supportCharts.length) {
      sections.push({
        ...section,
        title: t(`plots.section.${section.key}.title`),
        description: t(`plots.section.${section.key}.desc`),
        leadCharts,
        supportCharts,
      });
    }
  });

  const remainingCharts = charts.filter((chart) => !used.has(chart.id));

  if (remainingCharts.length) {
    sections.push({
      key: 'other',
      title: t('plots.section.other.title'),
      description: t('plots.section.other.desc'),
      accent: '#8e7f6a',
      leadCharts: remainingCharts,
      supportCharts: [],
    });
  }

  return sections;
}

function useChartMountReady(hasChart) {
  const containerRef = useRef(null);
  const [isReady, setIsReady] = useState(false);

  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!hasChart || !node) {
      return undefined;
    }

    let frameId = null;

    const update = () => {
      const { width, height } = node.getBoundingClientRect();
      setIsReady(width > 0 && height > 0);
    };

    const scheduleUpdate = () => {
      if (frameId != null) {
        cancelAnimationFrame(frameId);
      }
      frameId = requestAnimationFrame(update);
    };

    update();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => {
        scheduleUpdate();
      });
      observer.observe(node);

      return () => {
        if (frameId != null) {
          cancelAnimationFrame(frameId);
        }
        observer.disconnect();
      };
    }

    window.addEventListener('resize', scheduleUpdate);

    return () => {
      if (frameId != null) {
        cancelAnimationFrame(frameId);
      }
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [hasChart]);

  return {
    containerRef,
    isReady,
  };
}

function UpdatingPlotChart({ option, height, zoomByView, viewId }) {
  const chartRef = useRef(null);
  const zoomRef = useRef(zoomByView?.get(viewId) ?? null);
  const events = useMemo(() => ({ datazoom: () => {
    zoomRef.current = chartRef.current?.getEchartsInstance().getOption().dataZoom;
    if (zoomRef.current) zoomByView?.set(viewId, zoomRef.current);
  } }), [viewId, zoomByView]);
  return <ReactECharts ref={chartRef} option={preservePlotZoom(option, zoomRef.current)}
    notMerge lazyUpdate onEvents={events} style={{ width: '100%', height }} />;
}

function SummaryPill({ label, value, tone = 'default', themeTokens }) {
  const tones = {
    default: {
      background: themeTokens.summaryBackground,
      border: `1px solid ${themeTokens.summaryBorder}`,
      color: themeTokens.summaryText,
    },
    warning: {
      background: themeTokens.summaryWarningBackground,
      border: `1px solid ${themeTokens.summaryWarningBorder}`,
      color: themeTokens.summaryWarningText,
    },
  };

  const palette = tones[tone] || tones.default;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        minWidth: 112,
        padding: '12px 14px',
        borderRadius: 18,
        ...palette,
      }}
    >
      <span style={{ fontSize: '0.6875rem', color: themeTokens.summaryLabel }}>{label}</span>
      <strong style={{ fontSize: '1.0625rem', fontWeight: 700 }}>{value}</strong>
    </div>
  );
}

function WarningPanel({ warnings, onSelectChart, availableChartIds, themeTokens, t }) {
  const [warningExpanded, setWarningExpanded] = useState(false);
  const warningListId = useId();
  if (!warnings.length) {
    return null;
  }
  const visibleWarnings = warningExpanded ? warnings : warnings.slice(0, 2);
  const hiddenWarningCount = warnings.length - visibleWarnings.length;

  return (
    <section
      style={{
        display: 'grid',
        gap: 14,
        marginBottom: 28,
        padding: 16,
        borderRadius: 'calc(var(--radius-md) + 17px)',
        overflowWrap: 'anywhere',
        background: themeTokens.warningPanelBackground,
        border: `1px solid ${themeTokens.warningPanelBorder}`,
        boxShadow: themeTokens.warningPanelShadow,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 38,
            height: 38,
            flexShrink: 0,
            borderRadius: 'var(--radius-pill)',
            background: themeTokens.warningPanelIconBackground,
            color: themeTokens.warningPanelIconText,
          }}
        >
          <AlertTriangle size={18} />
        </div>
        <div>
          <div style={{ fontSize: '0.9375rem', fontWeight: 700, color: themeTokens.warningPanelTitle }}>{t('plots.warning.title')}</div>
          <div style={{ marginTop: 4, fontSize: '0.8125rem', color: themeTokens.warningPanelText }}>
            {t('plots.warning.body')}
          </div>
        </div>
      </div>

      <div id={warningListId} className="plot-warning-list" style={{ display: 'grid', gap: 12 }}>
        {visibleWarnings.map((warning, index) => {
          const details = getWarningDetails(warning);
          const chartIds = getWarningCharts(warning).filter((chartId) => availableChartIds.has(chartId));

          return (
            <div
              key={`${warning?.title || 'warning'}-${index}`}
              style={{
                display: 'grid',
                gap: 10,
                padding: 16,
                borderRadius: 'var(--radius-md)',
                background: themeTokens.warningPanelCardBackground,
                border: `1px solid ${themeTokens.warningPanelCardBorder}`,
              }}
            >
              <div>
                <div style={{ fontSize: '0.875rem', fontWeight: 700, color: themeTokens.warningPanelTitle }}>
                  {warning?.title || t('plots.warning.fallback_title')}
                </div>
                {warning?.message ? (
                  <div style={{ marginTop: 4, fontSize: '0.8125rem', color: themeTokens.warningPanelText }}>{warning.message}</div>
                ) : null}
              </div>

              {details.length ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  {details.map((detail) => (
                    <div
                      key={detail}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        background: themeTokens.warningPanelDetailBackground,
                        color: themeTokens.warningPanelDetailText,
                        fontSize: '0.8125rem',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {detail}
                    </div>
                  ))}
                </div>
              ) : null}

              {chartIds.length ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {chartIds.map((chartId) => (
                    <button
                      key={chartId}
                      onClick={() => onSelectChart(chartId)}
                      style={{
                        border: 'none',
                        cursor: 'pointer',
                        padding: '8px 12px',
                        borderRadius: 999,
                        background: themeTokens.warningPanelActionBackground,
                        color: themeTokens.warningPanelActionText,
                        fontSize: '0.75rem',
                        fontWeight: 600,
                      }}
                    >
                      {t('plots.warning.jump', { chartId })}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {warnings.length > 2 ? (
        <button
          type="button"
          className="plot-warning-toggle"
          aria-controls={warningListId}
          aria-expanded={warningExpanded}
          onClick={() => setWarningExpanded((value) => !value)}
          style={{
            justifySelf: 'start',
            padding: '0.5rem 1rem',
            borderRadius: 'var(--radius-pill)',
            background: themeTokens.warningPanelActionBackground,
            backgroundImage: 'none',
            color: themeTokens.warningPanelActionText,
            border: `1px solid ${themeTokens.warningPanelCardBorder}`,
            boxShadow: 'none',
            fontSize: '0.75rem',
          }}
        >
          {warningExpanded ? t('plots.warning.hide_details') : t('plots.warning.show_details', { count: hiddenWarningCount })}
        </button>
      ) : null}
    </section>
  );
}

function ChartInlineWarnings({ warnings, themeTokens, t }) {
  if (!warnings.length) {
    return null;
  }

  const detailLines = warnings.flatMap((warning) => {
    const details = getWarningDetails(warning);
    if (details.length) {
      return details.map((detail) => ({
        title: warning?.title || t('plots.warning.fallback_title'),
        detail,
      }));
    }
    return [
      {
        title: warning?.title || t('plots.warning.fallback_title'),
        detail: warning?.message || t('plots.inline_warning.detail_fallback'),
      },
    ];
  });

  const visibleLines = detailLines.slice(0, 4);
  const remainingCount = detailLines.length - visibleLines.length;

  return (
    <div
      style={{
        display: 'grid',
        gap: 10,
        padding: 14,
        borderRadius: 20,
        background: themeTokens.inlineWarningBackground,
        border: `1px solid ${themeTokens.inlineWarningBorder}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: themeTokens.warningPanelDetailText }}>
        <AlertTriangle size={16} />
        <strong style={{ fontSize: '0.8125rem' }}>{t('plots.inline_warning.title')}</strong>
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {visibleLines.map((item, index) => (
          <div
            key={`${item.title}-${index}`}
            style={{
              padding: '10px 12px',
              borderRadius: 14,
              background: themeTokens.inlineWarningItemBackground,
              color: themeTokens.warningPanelDetailText,
              fontSize: '0.75rem',
              lineHeight: 1.6,
              fontFamily: 'var(--font-mono)',
            }}
          >
            <strong>{item.title}</strong>
            <div>{item.detail}</div>
          </div>
        ))}
        {remainingCount > 0 ? (
          <div style={{ fontSize: '0.75rem', color: themeTokens.inlineWarningMuted }}>
            {t('plots.inline_warning.remaining', { count: remainingCount })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ChartCard({
  chart,
  chartRef,
  anchorId = chart?.id,
  cardTitle = chart?.title,
  controls = null,
  zoomByView,
  featured = false,
  accent = '#46a17d',
  hasWarning = false,
  chartWarnings = [],
  theme = 'dark',
  themeTokens,
  t,
  language,
}) {
  const chartHeight = featured ? Math.max(chart?.height || 420, 500) : Math.max(chart?.height || 360, 390);
  const summaries = Array.isArray(chart?.summary) ? chart.summary : [];
  const { containerRef, isReady } = useChartMountReady(!chart?.empty);
  const option = useMemo(() => isReady && !chart?.empty ? buildChartOption(chart, theme, language) : null,
    [chart, isReady, theme, language]);

  return (
    <article
      ref={chartRef}
      id={`plot-${anchorId}`}
      style={{
        minWidth: 0,
        display: 'grid',
        gap: 18,
        padding: featured ? 24 : 20,
        borderRadius: featured ? 30 : 26,
        background: themeTokens.cardBackground,
        border: `1px solid ${featured ? themeTokens.cardStrongBorder : themeTokens.cardBorder}`,
        boxShadow: featured
          ? themeTokens.cardStrongShadow
          : themeTokens.cardShadow,
      }}
    >
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '6px 10px',
                  borderRadius: 999,
                  background: `${accent}14`,
                  color: accent,
                  fontSize: '0.6875rem',
                  fontWeight: 700,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                {t(featured ? 'plots.chart.primary' : 'plots.chart.support')}
              </span>
              {hasWarning ? (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 10px',
                    borderRadius: 999,
                    background: themeTokens.warningBadgeBackground,
                    color: themeTokens.warningBadgeText,
                    fontSize: '0.6875rem',
                    fontWeight: 700,
                  }}
                >
                  <AlertTriangle size={12} />
                  {t('plots.chart.warning')}
                </span>
              ) : null}
            </div>

            <div style={{ display: 'grid', gap: 6 }}>
              <h3
                style={{
                  margin: 0,
                  fontSize: featured ? '1.75rem' : '1.375rem',
                  fontWeight: 800,
                  letterSpacing: 0,
                  color: themeTokens.cardTitle,
                }}
              >
                {cardTitle}
              </h3>
              {chart?.description ? (
                <p
                  style={{
                    margin: 0,
                    maxWidth: 760,
                    lineHeight: 1.65,
                    fontSize: '0.875rem',
                    color: themeTokens.cardText,
                  }}
                >
                  {chart.description}
                </p>
              ) : null}
            </div>
          </div>

          <div
            style={{
              width: 16,
              height: 16,
              flexShrink: 0,
              marginTop: 8,
              borderRadius: 999,
              background: accent,
              boxShadow: `0 0 0 8px ${accent}18`,
            }}
          />
        </div>

        {controls}
        {summaries.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {summaries.map((item) => (
              <SummaryPill
                key={`${chart.id}-${item.label}`}
                label={item.label}
                value={formatSummaryValue(item, language)}
                themeTokens={themeTokens}
              />
            ))}
          </div>
        ) : null}
        {chartWarnings.length ? <ChartInlineWarnings warnings={chartWarnings} themeTokens={themeTokens} t={t} /> : null}
      </div>

      {chart?.empty ? (
        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            minHeight: 220,
            borderRadius: 24,
            background: themeTokens.emptyBackground,
            border: `1px dashed ${themeTokens.emptyBorder}`,
            color: themeTokens.emptyText,
            textAlign: 'center',
            padding: 24,
          }}
        >
          <div style={{ display: 'grid', gap: 10 }}>
            <AlertTriangle size={24} style={{ justifySelf: 'center' }} />
            <strong>{chart?.message || t('plots.empty_chart')}</strong>
          </div>
        </div>
      ) : (
        <div
          ref={containerRef}
          style={{
            minWidth: 0,
            borderRadius: 28,
            padding: featured ? 18 : 14,
            minHeight: chartHeight + (featured ? 36 : 28),
            background: themeTokens.chartSurfaceBackground,
            border: `1px solid ${themeTokens.chartSurfaceBorder}`,
          }}
        >
          {isReady ? (
            chart?.id === 'sleep-schedule' ? (
              <SleepAverageChart baseOption={option} language={language}
                themeTokens={themeTokens} height={chartHeight} />
            ) : <UpdatingPlotChart key={chart.id} option={option} height={chartHeight} zoomByView={zoomByView} viewId={chart.id} />
          ) : (
            <div
              style={{
                height: chartHeight,
                borderRadius: 20,
                background: themeTokens.chartSkeletonBackground,
              }}
            />
          )}
        </div>
      )}
    </article>
  );
}

function RunningViews({ charts, active, onSelect, accent, themeTokens, t }) {
  if (charts.length < 2) return null;
  return (
    <div role="group" aria-label={t('plots.running.views')} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {charts.map(({ id }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === active}
          onClick={() => onSelect(id)}
          style={{
            padding: '8px 14px', borderRadius: 999, fontSize: '0.8125rem', fontWeight: 700,
            background: id === active ? `${accent}1f` : themeTokens.navChipBackground,
            color: id === active ? themeTokens.cardTitle : themeTokens.navChipText,
            border: `1px solid ${id === active ? accent : themeTokens.navChipBorder}`,
            boxShadow: 'none',
          }}
        >
          {t(`plots.running.${RUNNING_VIEWS[id]}`)}
        </button>
      ))}
    </div>
  );
}

function SectionBlock({ section, chartRefs, warningCharts, warningMap, runningCharts, runningView,
  setRunningView, runningZoom, theme, themeTokens, t }) {
  return (
    <section style={{ display: 'grid', gap: 20 }}>
      <div
        style={{
          display: 'grid',
          gap: 10,
          paddingBottom: 14,
          borderBottom: `1px solid ${themeTokens.sectionDivider}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              width: 12,
              height: 12,
              borderRadius: 999,
              background: section.accent,
              boxShadow: `0 0 0 8px ${section.accent}16`,
            }}
          />
          <div style={{ fontSize: '1.5rem', fontWeight: 800, letterSpacing: 0, color: themeTokens.sectionTitle }}>{section.title}</div>
        </div>
        <div style={{ fontSize: '0.875rem', lineHeight: 1.65, color: themeTokens.sectionText, maxWidth: 840 }}>
          {section.description}
        </div>
      </div>

      {section.leadCharts.length ? (
        <div
          style={{
            display: 'grid',
            gap: 18,
            gridTemplateColumns: 'minmax(0, 1fr)',
          }}
        >
          {section.leadCharts.map((chart) => {
            const grouped = chart.id === 'running';
            const displayed = grouped
              ? runningCharts.find((candidate) => candidate.id === runningView) || runningCharts[0]
              : chart;
            return <ChartCard
              key={chart.id}
              chart={displayed}
              anchorId={chart.id}
              cardTitle={chart.title}
              controls={grouped ? <RunningViews charts={runningCharts} active={displayed.id} onSelect={setRunningView}
                accent={section.accent} themeTokens={themeTokens} t={t} /> : null}
              zoomByView={grouped ? runningZoom : undefined}
              chartRef={(node) => {
                if (node) {
                  chartRefs.current.set(chart.id, node);
                } else {
                  chartRefs.current.delete(chart.id);
                }
              }}
              featured
              accent={section.accent}
              hasWarning={warningCharts.has(chart.id)}
              chartWarnings={warningMap.get(displayed.id) || []}
              theme={theme}
              themeTokens={themeTokens}
              t={t}
              language={section.language}
            />;
          })}
        </div>
      ) : null}

      {section.supportCharts.length ? (
        <div
          style={{
            display: 'grid',
            gap: 16,
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 620px), 1fr))',
          }}
        >
          {section.supportCharts.map((chart) => (
            <ChartCard
              key={chart.id}
              chart={chart}
              chartRef={(node) => {
                if (node) {
                  chartRefs.current.set(chart.id, node);
                } else {
                  chartRefs.current.delete(chart.id);
                }
              }}
              accent={section.accent}
              hasWarning={warningCharts.has(chart.id)}
              chartWarnings={warningMap.get(chart.id) || []}
              theme={theme}
              themeTokens={themeTokens}
              t={t}
              language={section.language}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default function Plots({ theme = 'dark', isVisible = true }) {
  const { effectiveLanguage, t } = useDisplayLanguage();
  const [charts, setCharts] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [generatedAt, setGeneratedAt] = useState(null);
  const [runningView, setRunningView] = useState('running');
  const [runningZoom] = useState(() => new Map());
  const chartRefs = useRef(new Map());
  const updaterRef = useRef(null);
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const errorTextRef = useRef(null);
  errorTextRef.current = {
    fallback: t('plots.error_load'),
    retry: t('plots.auto_update_incomplete'),
  };
  const themeTokens = useMemo(() => getChartTheme(theme), [theme]);

  useEffect(() => {
    const updater = createPlotsUpdater({
      fetchJson: fetchBackendJson,
      onData(data) {
        setCharts(data.charts);
        setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
        setGeneratedAt(data.generated_at || null);
      },
      onError(fetchError) {
        setError(!fetchError ? null : fetchError.message === 'plots_retry_required'
          ? errorTextRef.current.retry : fetchError.message || errorTextRef.current.fallback);
      },
      onState({ loading, refreshing }) {
        setIsLoading(loading);
        setIsRefreshing(refreshing);
      },
    });
    updaterRef.current = updater;
    const syncVisibility = () => updater.setActive(isVisibleRef.current && document.visibilityState !== 'hidden');
    const onFocus = () => {
      syncVisibility();
      updater.check();
    };
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', onFocus);
    syncVisibility();
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', onFocus);
      updater.dispose();
      updaterRef.current = null;
    };
  }, []);

  useEffect(() => {
    updaterRef.current?.setActive(isVisible && document.visibilityState !== 'hidden');
  }, [isVisible]);

  const localizedCharts = useMemo(
    () => {
      const hrc = charts.find((chart) => chart.id === 'running-hrc');
      const form = charts.find((chart) => chart.id === 'running-form');
      return charts.map((chart) => localizePlotChart(
        chart.id === 'running' ? buildRunningOverview(chart, hrc, form) : chart, effectiveLanguage,
      ));
    },
    [charts, effectiveLanguage],
  );
  const localizedWarnings = useMemo(
    () => localizePlotWarnings(warnings, effectiveLanguage),
    [warnings, effectiveLanguage],
  );
  const runningCharts = useMemo(() => Object.keys(RUNNING_VIEWS)
    .map((id) => localizedCharts.find((chart) => chart.id === id)).filter(Boolean), [localizedCharts]);
  const visibleCharts = useMemo(() => {
    const otherCharts = localizedCharts.filter((chart) => chart.id !== 'balance')
      .filter((chart) => !Object.hasOwn(RUNNING_VIEWS, chart.id));
    return runningCharts.length ? [{ id: 'running', title: t('plots.running.title') }, ...otherCharts] : otherCharts;
  }, [localizedCharts, runningCharts, t]);
  const visibleChartIds = useMemo(() => new Set(
    [...visibleCharts, ...runningCharts].map((chart) => chart.id),
  ), [visibleCharts, runningCharts]);
  const sections = useMemo(
    () => buildSections(visibleCharts, t).map((section) => ({ ...section, language: effectiveLanguage })),
    [effectiveLanguage, t, visibleCharts],
  );

  const warningCharts = useMemo(() => {
    const ids = new Set();
    localizedWarnings.forEach((warning) => {
      getWarningCharts(warning).forEach((chartId) => {
        ids.add(chartId);
        if (Object.hasOwn(RUNNING_VIEWS, chartId)) ids.add('running');
      });
    });
    return ids;
  }, [localizedWarnings]);

  const warningMap = useMemo(() => {
    const chartWarningMap = new Map();
    localizedWarnings.forEach((warning) => {
      getWarningCharts(warning).forEach((chartId) => {
        if (!chartWarningMap.has(chartId)) {
          chartWarningMap.set(chartId, []);
        }
        chartWarningMap.get(chartId).push(warning);
      });
    });
    return chartWarningMap;
  }, [localizedWarnings]);

  const navigationCharts = useMemo(() => {
    const orderedCharts = [];

    sections.forEach((section) => {
      section.leadCharts.forEach((chart) => orderedCharts.push(chart));
      section.supportCharts.forEach((chart) => orderedCharts.push(chart));
    });

    return orderedCharts;
  }, [sections]);

  const sectionCount = sections.length;
  const warningCount = localizedWarnings.length;
  const generatedText = formatGeneratedAt(generatedAt, effectiveLanguage, t);

  const scrollToChart = useCallback((chartId) => {
    const grouped = Object.hasOwn(RUNNING_VIEWS, chartId);
    if (grouped) setRunningView(chartId);
    const node = chartRefs.current.get(grouped ? 'running' : chartId);
    if (!node) {
      return;
    }

    node.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }, []);

  return (
    <div
      style={{
        minHeight: '100%',
        background: themeTokens.pageBackground,
      }}
    >
      <div
        style={{
          maxWidth: 1480,
          margin: '0 auto',
          padding: '32px 28px 48px',
          display: 'grid',
          gap: 28,
        }}
      >
        <header
          style={{
            display: 'grid',
            gap: 22,
            padding: 28,
            borderRadius: 34,
            background: themeTokens.pageHeaderBackground,
            border: `1px solid ${themeTokens.pageHeaderBorder}`,
            boxShadow: themeTokens.pageHeaderShadow,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ display: 'grid', gap: 12, maxWidth: 860 }}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  borderRadius: 999,
                  background: themeTokens.heroChipBackground,
                  color: themeTokens.heroChipText,
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  width: 'fit-content',
                  letterSpacing: '0.03em',
                }}
              >
                <LineChart size={14} />
                {t('plots.hero.chip')}
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                <h1
                  style={{
                    margin: 0,
                    fontSize: 'clamp(2.125rem, 4vw, 3.25rem)',
                    lineHeight: 1,
                  letterSpacing: 0,
                    color: themeTokens.pageTitle,
                  }}
                >
                  {t('plots.hero.title')}
                </h1>
                <p
                  style={{
                    margin: 0,
                    fontSize: '0.9375rem',
                    lineHeight: 1.75,
                    color: themeTokens.pageText,
                    maxWidth: 760,
                  }}
                >
                  {t('plots.hero.desc')}
                </p>
                <small style={{ color: themeTokens.pageText }}>{t('plots.auto_update_note')}</small>
              </div>
            </div>

            <button
              onClick={() => updaterRef.current?.refresh()}
              disabled={isRefreshing}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 10,
                border: 'none',
                cursor: isRefreshing ? 'default' : 'pointer',
                padding: '14px 18px',
                borderRadius: 18,
                background: isRefreshing
                  ? themeTokens.refreshButtonDisabledBackground
                  : themeTokens.refreshButtonBackground,
                color: themeTokens.refreshButtonText,
                fontSize: '0.8125rem',
                fontWeight: 700,
                boxShadow: isRefreshing ? 'none' : themeTokens.cardShadow,
              }}
            >
              <RefreshCw size={15} />
              {isRefreshing ? t('plots.refreshing') : t('plots.refresh')}
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <SummaryPill label={t('plots.summary.chart_count')} value={`${visibleCharts.length}`} themeTokens={themeTokens} />
            <SummaryPill label={t('plots.summary.section_count')} value={`${sectionCount}`} themeTokens={themeTokens} />
            <SummaryPill
              label={t('plots.summary.warning_count')}
              value={`${warningCount}`}
              tone={warningCount ? 'warning' : 'default'}
              themeTokens={themeTokens}
            />
            <SummaryPill label={t('plots.summary.generated_at')} value={generatedText} themeTokens={themeTokens} />
          </div>
          <div style={{ color: themeTokens.pageText, fontSize: '0.75rem' }}>
            {effectiveLanguage === 'en' ? 'While visible, checks for source changes every 30 seconds; unchanged charts are not redrawn.'
              : '页面可见时每30秒检查源数据变化；数据未变不重绘，切回页面立即检查。'}
          </div>

          {navigationCharts.length ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {navigationCharts.map((chart) => (
                <button
                  key={chart.id}
                  onClick={() => scrollToChart(chart.id)}
                  style={{
                    border: 'none',
                    cursor: 'pointer',
                    padding: '10px 14px',
                    borderRadius: 999,
                    background: warningCharts.has(chart.id)
                      ? themeTokens.navChipWarningBackground
                      : themeTokens.navChipBackground,
                    color: warningCharts.has(chart.id) ? themeTokens.navChipWarningText : themeTokens.navChipText,
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    boxShadow: `inset 0 0 0 1px ${themeTokens.navChipBorder}`,
                  }}
                >
                  {chart.title}
                </button>
              ))}
            </div>
          ) : null}
        </header>

        {error ? (
          <section
            style={{
              padding: 18,
              borderRadius: 24,
              background: themeTokens.errorBackground,
              border: `1px solid ${themeTokens.errorBorder}`,
              color: themeTokens.errorText,
            }}
          >
            <div style={{ fontWeight: 700 }}>{t('plots.error_title')}</div>
            <div style={{ marginTop: 6, fontSize: '0.875rem' }}>{error}</div>
          </section>
        ) : null}

        <WarningPanel
          warnings={localizedWarnings}
          onSelectChart={scrollToChart}
          availableChartIds={visibleChartIds}
          themeTokens={themeTokens}
          t={t}
        />

        {isLoading ? (
          <section
            style={{
              display: 'grid',
              gap: 16,
              gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            }}
          >
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={`loading-${index}`}
                style={{
                  minHeight: index < 2 ? 420 : 320,
                  borderRadius: 28,
                  background: themeTokens.loadingBackground,
                  border: `1px solid ${themeTokens.cardBorder}`,
                }}
              />
            ))}
          </section>
        ) : null}

        {!isLoading && !visibleCharts.length ? (
          <section
            style={{
              padding: 32,
              borderRadius: 28,
              background: themeTokens.emptySectionBackground,
              border: `1px solid ${themeTokens.emptySectionBorder}`,
              color: themeTokens.emptySectionText,
            }}
          >
            {t('plots.empty')}
          </section>
        ) : null}

        {!isLoading && sections.length ? (
          <main style={{ display: 'grid', gap: 34 }}>
            {sections.map((section) => (
              <SectionBlock
                key={section.key}
                section={section}
                chartRefs={chartRefs}
                warningCharts={warningCharts}
                warningMap={warningMap}
                runningCharts={runningCharts}
                runningView={runningView}
                setRunningView={setRunningView}
                runningZoom={runningZoom}
                theme={theme}
                themeTokens={themeTokens}
                t={t}
              />
            ))}
          </main>
        ) : null}
      </div>
    </div>
  );
}
