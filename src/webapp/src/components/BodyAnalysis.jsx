import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import FaceHistory from './FaceHistory';
import ReactECharts from '../utils/echarts.js';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import { buildBackendUrl, fetchBackendJson } from '../utils/backendRequest.js';
import { loadSettingsState, saveSettingsState } from '../utils/settingsState.js';
import { getPlatformAdapter } from '../utils/platformAdapter.js';
import { assetPathForRecord, formatMetric, safeRecordName, visibleLegTrendSeries, visibleTrend } from '../utils/bodyAnalysisViewModel.js';
import { chooseAndSaveDirectory, createBodyAnalysisPoller, environmentGuidance, requestOptionalInstall, shouldMountFaceHistory } from '../utils/bodyAnalysisActions.js';
import { getChartTheme } from '../utils/chartTheme.js';

const AvatarStudio = lazy(() => import('../avatar/AvatarStudio.jsx'));

const DIRECTORY_FIELDS = {
  leg: 'bodyAnalysisLegDir',
  scalp: 'bodyAnalysisScalpDir',
  model: 'bodyAnalysisModelDir',
};

function displayDirectory(value) {
  return value ? safeRecordName(value.replace(/[\\/]+$/, '')) : '—';
}

function ReportImage({ path, report, assetVersion, label }) {
  const assetPath = assetPathForRecord(path, report?.assets, assetVersion);
  if (!assetPath) return null;
  return <figure style={{ margin: 0 }}><img key={assetPath} src={buildBackendUrl(assetPath)} alt={label} loading="lazy" style={{ maxWidth: '100%', maxHeight: 250, borderRadius: 8 }} /><figcaption>{label}</figcaption></figure>;
}

function TrendChart({ title, unit, data, color, theme, t }) {
  const themeTokens = getChartTheme(theme);
  const dates = data.map(([date]) => date);
  const option = {
    animation: false,
    color: [color],
    grid: { left: 54, right: 18, top: 24, bottom: 38, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: themeTokens.tooltipBackground,
      textStyle: { color: themeTokens.tooltipText },
      borderColor: themeTokens.gridColor,
      formatter: (items) => {
        const item = items?.[0];
        if (!item) return '';
        const photos = data[item.dataIndex]?.[2] ?? 1;
        return `${item.axisValue}<br/>${item.marker}${title}: ${formatMetric(item.value)} ${unit}<br/>${t('body_analysis.photo_samples', { count: photos })}`;
      },
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: dates,
      axisLabel: { color: themeTokens.axisColor },
      axisLine: { lineStyle: { color: themeTokens.gridColor } },
    },
    yAxis: {
      type: 'value',
      name: unit,
      min: 0,
      nameTextStyle: { color: themeTokens.axisColor },
      axisLabel: { color: themeTokens.axisColor },
      axisLine: { lineStyle: { color: themeTokens.gridColor } },
      splitLine: { lineStyle: { color: themeTokens.gridColor } },
    },
    series: [{
      name: title,
      type: 'line',
      data: data.map(([, value]) => value),
      showSymbol: true,
      symbol: 'circle',
      symbolSize: 8,
      smooth: false,
      lineStyle: { width: 3 },
      emphasis: { focus: 'series' },
    }],
  };
  return <article className="glass-panel" style={{ minWidth: 0, padding: 16 }}>
    <h3>{title}</h3>
    <ReactECharts option={option} notMerge lazyUpdate style={{ width: '100%', height: 280 }} />
  </article>;
}

function ReportSection({ kind, report, assetVersion, t, theme }) {
  const records = Array.isArray(report?.[kind]?.records) ? report[kind].records : [];
  const trend = visibleTrend(report, kind);
  const legSeries = kind === 'leg' ? visibleLegTrendSeries(report) : [];
  return (
    <section aria-label={t(kind === 'leg' ? 'body_analysis.tab.leg' : 'body_analysis.tab.scalp')}>
      <p>{t('body_analysis.record_count', { count: records.length })}</p>
      {trend.length === 0 && <p>{t(kind === 'leg' ? 'body_analysis.no_verified_trend' : 'body_analysis.no_verified_scalp_trend')}</p>}
      {kind === 'leg' && trend.length > 0 && <p>{t('body_analysis.leg_proxy_notice')}</p>}
      {kind === 'leg' && trend.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 16, marginBottom: 16 }}>
        {legSeries.map((series, index) => <TrendChart
          key={series.key}
          title={t(index === 0 ? 'body_analysis.hair_count_chart' : 'body_analysis.density_chart')}
          unit={t(index === 0 ? 'body_analysis.hair_count_unit' : 'body_analysis.density_unit')}
          data={series.data}
          color={index === 0 ? '#4f7cff' : '#46a17d'}
          theme={theme}
          t={t}
        />)}
      </div>}
      {trend.length > 0 && <div style={{ overflowX: 'auto', marginBottom: 16 }}><table>
        <thead><tr><th>{t('body_analysis.captured_at')}</th><th>{t(kind === 'leg' ? 'body_analysis.hair_count' : 'body_analysis.hair_region')}</th><th>{t(kind === 'leg' ? 'body_analysis.density' : 'body_analysis.texture')}</th></tr></thead>
        <tbody>{trend.map((point) => <tr key={point.date}><td>{point.date}</td><td>{formatMetric(kind === 'leg' ? point.hair_count : point.hair_region_fraction_percent)}</td><td>{formatMetric(kind === 'leg' ? point.hair_density_per_mpx : point.texture_fraction_percent)}</td></tr>)}</tbody>
      </table></div>}
      {records.length === 0 && <p>{t('body_analysis.no_records')}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 16 }}>
        {records.map((record, index) => (
          <article className="glass-panel" key={`${kind}-${index}`} style={{ padding: 16 }}>
            <h3>{safeRecordName(record.file_name) || t('body_analysis.photo_number', { number: index + 1 })}</h3>
            <p>{t('body_analysis.captured_at')}: {record.timestamp_verified ? String(record.captured_at || '—') : t('body_analysis.date_unverified')}</p>
            <p>{t('body_analysis.review_status')}: {record.review_status === 'accepted' ? t('body_analysis.accepted') : t('body_analysis.unreviewed')}</p>
            <p>{t('body_analysis.texture')}: {formatMetric(record.texture_fraction_percent)}%</p>
            {kind === 'leg' && <p>{t('body_analysis.hair_count')}: {formatMetric(record.hair_count)}</p>}
            {kind === 'scalp' && <p>{t('body_analysis.hair_region')}: {formatMetric(record.hair_region_fraction_percent)}%</p>}
            {kind === 'scalp' && <p>{t('body_analysis.scalp_candidate_rejected')}</p>}
            {Array.isArray(record.quality_flags) && record.quality_flags.length > 0 && (
              <details className="inline-disclosure body-quality-disclosure">
                <summary>{t('body_analysis.quality')}</summary>
                <div className="disclosure-content">
                  <ul>{record.quality_flags.map((flag, flagIndex) => <li key={flagIndex}>{String(flag)}</li>)}</ul>
                </div>
              </details>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginTop: 12 }}>
              <ReportImage path={record.overlay_path} report={report} assetVersion={assetVersion} label={t('body_analysis.overlay')} />
              <ReportImage path={record.mask_path} report={report} assetVersion={assetVersion} label={t('body_analysis.mask')} />
              <ReportImage path={record.texture_mask_path} report={report} assetVersion={assetVersion} label={t('body_analysis.texture_mask')} />
              <ReportImage path={record.line_mask_path} report={report} assetVersion={assetVersion} label={t('body_analysis.line_mask')} />
              {kind === 'scalp' && <ReportImage path={record.scalp_candidate_overlay_path} report={report} assetVersion={assetVersion} label={t('body_analysis.rejected_candidate')} />}
              {kind === 'scalp' && <ReportImage path={record.scalp_candidate_mask_path} report={report} assetVersion={assetVersion} label={t('body_analysis.rejected_candidate_mask')} />}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export default function BodyAnalysis({ theme = 'dark' }) {
  const { t } = useDisplayLanguage();
  const [subtab, setSubtab] = useState('dark-circles');
  const [settings, setSettings] = useState(null);
  const [status, setStatus] = useState(null);
  const [publishedReport, setPublishedReport] = useState(null);
  const publishedRef = useRef(null);
  const legacyAssetVersionRef = useRef(0);
  const report = publishedReport?.report || null;
  const assetVersion = publishedReport?.assetVersion || null;
  const pollerRef = useRef(null);
  const tRef = useRef(t);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => { tRef.current = t; }, [t]);

  const refresh = useCallback((options) => pollerRef.current?.refresh(options) ?? Promise.resolve(null), []);

  useEffect(() => {
    let mounted = true;
    const poller = createBodyAnalysisPoller({
      readStatus: (signal) => fetchBackendJson('/api/v1/body-analysis/status', { retryPolicy: 'poll', signal }),
      readReport: (signal) => fetchBackendJson('/api/v1/body-analysis/report', { retryPolicy: 'poll', signal }),
      onResult: (result) => {
        if (result.status) setStatus(result.status);
        if (result.report && result.report !== publishedRef.current?.report) {
          const next = {
            report: result.report,
            assetVersion: result.reportRevision || `legacy-${++legacyAssetVersionRef.current}`,
          };
          publishedRef.current = next;
          setPublishedReport(next);
        }
        if (result.error === 'status_unavailable') setMessage(tRef.current('body_analysis.status_unavailable'));
      },
    });
    pollerRef.current = poller;
    void loadSettingsState().then((state) => { if (mounted) setSettings(state.settings); }).catch(() => {
      if (mounted) setMessage(tRef.current('body_analysis.settings_unavailable'));
    });
    void poller.refresh();
    const timer = window.setInterval(() => { void poller.refresh(); }, 5000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      poller.dispose();
      if (pollerRef.current === poller) pollerRef.current = null;
    };
  }, []);

  const saveField = async (field, value) => {
    setBusy(true);
    setMessage('');
    try {
      const next = await saveSettingsState({ [field]: value });
      setSettings(next.settings);
      await refresh({ force: true });
    } catch {
      setMessage(t('body_analysis.save_failed'));
    } finally {
      setBusy(false);
    }
  };

  const chooseDirectory = async (kind) => {
    setBusy(true);
    setMessage('');
    try {
      const result = await chooseAndSaveDirectory(kind, {
        pick: getPlatformAdapter().paths.pickBodyAnalysisDirectory,
        save: (fields) => saveSettingsState(fields),
      });
      if (result) {
        setSettings(result.settings);
        await refresh({ force: true });
      }
    } catch {
      setMessage(t('body_analysis.pick_failed'));
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action) => {
    setBusy(true);
    setMessage('');
    try {
      if (action === 'install') {
        await requestOptionalInstall(status, () => fetchBackendJson('/api/v1/body-analysis/install', { method: 'POST', retryPolicy: 'mutation' }));
      } else {
        await fetchBackendJson('/api/v1/body-analysis/retry', { method: 'POST', retryPolicy: 'mutation' });
      }
      await refresh({ force: true });
    } catch {
      setMessage(t('body_analysis.action_failed'));
    } finally {
      setBusy(false);
    }
  };

  const guidance = environmentGuidance(status);

  return (
    <section style={{ padding: '0 1rem 1rem', minHeight: '100%' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1.25rem', marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>{t('body_analysis.title')}</h2>
        <nav aria-label={t('body_analysis.subpages')} className="glass-segments">
        {[
          ['dark-circles', 'body_analysis.tab.dark_circles'],
          ['avatar', 'body_analysis.tab.avatar'],
          ['leg', 'body_analysis.tab.leg'],
          ['scalp', 'body_analysis.tab.scalp'],
        ].map(([key, label]) => <button type="button" key={key} aria-current={subtab === key ? 'page' : undefined} onClick={() => setSubtab(key)}>{t(label)}</button>)}
        </nav>
      </div>
      {subtab === 'avatar' ? (
        <Suspense fallback={<p role="status">{t('body_analysis.tab.avatar')}…</p>}>
          <AvatarStudio />
        </Suspense>
      ) : shouldMountFaceHistory(subtab) ? <FaceHistory isVisible /> : (
        <>
          <div className="glass-panel" style={{ padding: 16, marginBottom: 16 }}>
            <h3>{t('body_analysis.local_setup')}</h3>
            <p>{t('body_analysis.local_only')}</p>
            <label><input type="checkbox" checked={settings?.bodyAnalysisEnabled === true} disabled={busy || !settings} onChange={(event) => { void saveField('bodyAnalysisEnabled', event.target.checked); }} /> {t('body_analysis.auto_scan')}</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 12 }}>
              {Object.keys(DIRECTORY_FIELDS).map((kind) => <div key={kind}>
                <button type="button" disabled={busy || !getPlatformAdapter().capabilities.pickBodyAnalysisDirectory} onClick={() => { void chooseDirectory(kind); }}>{t(`body_analysis.choose_${kind}`)}</button>
                <span style={{ marginLeft: 8 }}>{displayDirectory(settings?.[DIRECTORY_FIELDS[kind]])}</span>
              </div>)}
            </div>
            <p>{t('body_analysis.status')}: {t(`body_analysis.status_${status?.status || 'unknown'}`)}</p>
            {status?.progress && <p>{t('body_analysis.progress', { done: status.progress.completed ?? 0, total: status.progress.total ?? 0 })}</p>}
            {guidance && <p>{t(guidance.messageKey)}</p>}
            {guidance?.canInstall && <button type="button" disabled={busy} onClick={() => { void runAction('install'); }}>{t('body_analysis.install')}</button>}
            <button type="button" disabled={busy || settings?.bodyAnalysisEnabled !== true} onClick={() => { void runAction('retry'); }}>{t('body_analysis.retry')}</button>
            {message && <p role="alert">{message}</p>}
            {status?.error && <p role="alert">{t('body_analysis.action_failed')}</p>}
          </div>
          {report && <ReportSection kind={subtab} report={report} assetVersion={assetVersion} t={t} theme={theme} />}
          {!report && <p>{t('body_analysis.no_report')}</p>}
          {report && status?.status === 'running' && <p>{t('body_analysis.showing_previous_report')}</p>}
          {report && status?.status === 'failed' && <p>{t('body_analysis.showing_previous_report')}</p>}
        </>
      )}
    </section>
  );
}
