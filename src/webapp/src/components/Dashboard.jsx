import { useEffect, useState, useCallback, useRef } from 'react';
import CameraFeed from './CameraFeed';
import DashboardActivityTimeline from './DashboardActivityTimeline.jsx';
import './Dashboard.css';
import {
  Activity,
  Cpu,
  HardDrive,
  Database,
  Clock,
  Calendar,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Monitor,
  Wind,
  Heart,
} from 'lucide-react';
import { buildBackendUrl, fetchBackend, fetchBackendJson } from '../utils/backendRequest';
import { buildBrowserLocationQuery } from '../utils/locationSample.js';
import { shouldUseDashboardGeolocation } from './dashboardAqiPolicy.js';
import { getStorageForecastPresentation } from './storageForecast.js';
import { formatTemperature } from './hardwareTemperature.js';
import {
  degradeFocusHealthSnapshot,
  getFocusStatusPresentation,
  isValidFocusHealthSnapshot,
} from './focusStatus.js';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';

async function getGeolocationPermissionState() {
  if (!navigator.permissions?.query) {
    return null;
  }

  try {
    const permissionStatus = await navigator.permissions.query({ name: 'geolocation' });
    return permissionStatus.state;
  } catch {
    return null;
  }
}

export default function Dashboard({ isVisible = false }) {
  const { effectiveLanguage, t } = useDisplayLanguage();
  const [stats, setStats] = useState(null);
  const [latestImages, setLatestImages] = useState({ photo: null, screenshot: null });
  const [time, setTime] = useState(new Date());
  const [aqi, setAqi] = useState(null);
  const [aqiUnavailable, setAqiUnavailable] = useState(false);
  const [healthStats, setHealthStats] = useState(null);
  const [mediaPrivacyRevealed, setMediaPrivacyRevealed] = useState(false);
  const [folderStatus, setFolderStatus] = useState('');
  const pollErrorLoggedRef = useRef({});

  const logPollErrorOnce = useCallback((key, message, error) => {
    if (pollErrorLoggedRef.current[key]) {
      return;
    }
    pollErrorLoggedRef.current[key] = true;
    console.error(message, error);
  }, []);

  const fetchStats = useCallback(async () => {
    try {
      const data = await fetchBackendJson('/api/v1/system/statistics', { retryPolicy: 'poll' });
      setStats(data);
    } catch (err) {
      setStats((previous) => previous ? {
        ...previous,
        storage_forecast: null,
        cpu_temperature_c: null,
        gpu_temperature_c: null,
      } : null);
      logPollErrorOnce('stats', 'Failed to fetch stats', err);
    }
  }, [logPollErrorOnce]);

  const fetchLatestImages = useCallback(async () => {
    try {
      const data = await fetchBackendJson('/api/v1/media/latest', { retryPolicy: 'poll' });

      if (data.photo?.startsWith('/')) {
        data.photo = buildBackendUrl(data.photo);
      }

      if (data.screenshot?.startsWith('/')) {
        data.screenshot = buildBackendUrl(data.screenshot);
      }

      setLatestImages(data);
    } catch (err) {
      logPollErrorOnce('latestImages', 'Failed to fetch latest images', err);
    }
  }, [logPollErrorOnce]);

  const fetchAqiBackend = useCallback(async (position = null) => {
    try {
      const locationQuery = buildBrowserLocationQuery(position);
      const url = locationQuery ? `/api/v1/system/air-quality?${locationQuery}` : '/api/v1/system/air-quality';

      const res = await fetchBackend(url, { retryPolicy: 'poll', allowHttpError: true });
      if (!res.ok) {
        setAqi(null);
        setAqiUnavailable(true);
        await res.body?.cancel();
        return;
      }

      const data = await res.json();
      const available = data?.status !== 'unavailable' && Number.isFinite(data?.aqi);
      setAqi(available ? data : null);
      setAqiUnavailable(!available);
    } catch (err) {
      setAqi(null);
      setAqiUnavailable(true);
      logPollErrorOnce('aqi', 'Failed to fetch AQI', err);
    }
  }, [logPollErrorOnce]);

  const fetchAqi = useCallback(async ({ allowPrompt = false } = {}) => {
    if (!navigator.geolocation) {
      void fetchAqiBackend();
      return;
    }

    const permissionState = await getGeolocationPermissionState();
    if (!shouldUseDashboardGeolocation({ isVisible: allowPrompt, permissionState })) {
      void fetchAqiBackend();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        void fetchAqiBackend(position);
      },
      (error) => {
        if (error.code !== 1) {
          console.error('Geolocation error:', error);
        }
        void fetchAqiBackend();
      },
      { timeout: 10000, maximumAge: 0, enableHighAccuracy: true },
    );
  }, [fetchAqiBackend]);

  const markHealthMeasurementUnavailable = useCallback(() => {
    setHealthStats((previous) => degradeFocusHealthSnapshot(previous));
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetchBackend('/api/v1/health/sedentary', {
        retryPolicy: 'poll',
        allowHttpError: true,
      });
      if (!res.ok) {
        markHealthMeasurementUnavailable();
        return;
      }

      const data = await res.json();
      if (!isValidFocusHealthSnapshot(data)) {
        markHealthMeasurementUnavailable();
        return;
      }
      setHealthStats(data);
    } catch (err) {
      markHealthMeasurementUnavailable();
      logPollErrorOnce('health', 'Failed to fetch health stats', err);
    }
  }, [logPollErrorOnce, markHealthMeasurementUnavailable]);

  const openFolder = async (type) => {
    try {
      const res = await fetchBackend('/api/v1/media/open-folder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Vantage-Intent': 'open-folder',
        },
        body: JSON.stringify({ type }),
        retryPolicy: 'mutation',
        allowHttpError: true,
      });
      const data = await res.json();

      if (!res.ok) {
        setFolderStatus(t('dashboard.alert.open_folder_failed', { error: data.error || 'Unknown error' }));
      }
    } catch (err) {
      console.error('Failed to open folder', err);
      setFolderStatus(t('dashboard.alert.network_error'));
    }
  };

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    const bootstrapTimer = setTimeout(() => {
      void fetchStats();
      void fetchLatestImages();
      void fetchAqi({ allowPrompt: isVisible });
      void fetchHealth();
    }, 0);

    const statsInterval = setInterval(() => void fetchStats(), 5000);
    const imagesInterval = setInterval(() => void fetchLatestImages(), 10000);
    const aqiInterval = setInterval(() => void fetchAqi({ allowPrompt: isVisible }), 600000);
    const healthInterval = setInterval(() => void fetchHealth(), 10000);

    return () => {
      clearInterval(timer);
      clearTimeout(bootstrapTimer);
      clearInterval(statsInterval);
      clearInterval(imagesInterval);
      clearInterval(aqiInterval);
      clearInterval(healthInterval);
    };
  }, [fetchStats, fetchLatestImages, fetchAqi, fetchHealth, isVisible]);

  const storageForecastPresentation = getStorageForecastPresentation(stats?.storage_forecast);
  const focusStatusPresentation = getFocusStatusPresentation(healthStats);
  const toggleMediaPrivacy = () => setMediaPrivacyRevealed((prev) => !prev);

  return (
    <div className="dashboard-page">
      <div className="glass-panel dashboard-top-row">
        <h2 className="dashboard-title">
          <Activity aria-hidden="true" />
          {t('dashboard.title')}
        </h2>
        <div className="dashboard-actions">
          <button type="button" className="dashboard-quick-button" onClick={() => openFolder('photo')}>
            <ImageIcon aria-hidden="true" />
            {t('dashboard.open_photos')}
          </button>
          <button type="button" className="dashboard-quick-button" onClick={() => openFolder('screenshot')}>
            <Monitor aria-hidden="true" />
            {t('dashboard.open_screenshots')}
          </button>
        </div>
        <div className="dashboard-clock-group">
          <div className="dashboard-clock" style={{ fontFamily: 'var(--font-mono)' }}>
            <Clock aria-hidden="true" />
            {time.toLocaleTimeString(effectiveLanguage)}
          </div>
          <div className="dashboard-date">
            <Calendar aria-hidden="true" />
            {time.toLocaleDateString(effectiveLanguage)}
          </div>
        </div>
        {folderStatus && <div className="dashboard-folder-status" role="status">{folderStatus}</div>}
      </div>

      <DashboardActivityTimeline time={time} isVisible={isVisible} />

      <div className="dashboard-media-grid">
        <SnapshotCard
          icon={<ImageIcon aria-hidden="true" />}
          title={t('dashboard.latest_photo')}
          image={latestImages.photo}
          alt={t('dashboard.latest_photo_alt')}
          revealed={mediaPrivacyRevealed}
          onToggle={toggleMediaPrivacy}
        />
        <CameraFeed isVisible={isVisible} privacyRevealed={mediaPrivacyRevealed} />
        <SnapshotCard
          icon={<Monitor aria-hidden="true" />}
          title={t('dashboard.latest_screenshot')}
          image={latestImages.screenshot}
          alt={t('dashboard.latest_screenshot_alt')}
          revealed={mediaPrivacyRevealed}
          onToggle={toggleMediaPrivacy}
        />
      </div>

      <div className="dashboard-stats-grid">
        <StatCard
          icon={<Cpu />}
          title={t('dashboard.stat.cpu_usage')}
          value={`${stats?.cpu_usage || 0}%`}
          subValue={t('dashboard.stat.hardware_temperatures', {
            cpu: formatTemperature(stats?.cpu_temperature_c, t),
            gpu: formatTemperature(stats?.gpu_temperature_c, t),
          })}
          color="#a29bfe"
        />
        <StatCard
          icon={<Activity />}
          title={t('dashboard.stat.memory')}
          value={`${stats?.memory_used_gb || 0} GB`}
          subValue={t('dashboard.stat.memory_used', { percent: stats?.memory_percent || 0 })}
          color="#00d2d3"
        />
        <StatCard
          icon={<HardDrive />}
          title={t('dashboard.stat.disk_free')}
          value={`${stats?.disk_free_gb || 0} GB`}
          subValue={t(storageForecastPresentation.remaining.key, storageForecastPresentation.remaining.params)}
          color="#ff7675"
        />
        <StatCard
          icon={<Database />}
          title={t('dashboard.stat.storage_used')}
          value={(() => {
            const mb = stats?.storage_used_mb || 0;
            const formattedValue = mb > 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb} MB`;
            return `${stats?.storage_scan_truncated ? '≥ ' : ''}${formattedValue}`;
          })()}
          subValue={stats?.storage_scan_truncated
            ? t('dashboard.stat.storage_partial')
            : t(storageForecastPresentation.averageCapture.key, storageForecastPresentation.averageCapture.params)}
          color="#55efc4"
        />
        <StatCard
          icon={<Wind />}
          title={t('dashboard.stat.air_quality')}
          value={aqi?.aqi ?? '--'}
          subValue={aqi ? `${aqi.city} - ${aqi.level}` : t(aqiUnavailable ? 'dashboard.stat.unavailable' : 'dashboard.stat.loading')}
          color={aqi?.color || '#b2bec3'}
          tintTitle={Boolean(aqi?.color)}
        />
        <StatCard
          icon={<Heart />}
          title={t(focusStatusPresentation.titleKey)}
          value={t(focusStatusPresentation.valueKey, focusStatusPresentation.valueParams)}
          subValue={t(focusStatusPresentation.detailKey, focusStatusPresentation.detailParams)}
          color={focusStatusPresentation.isNearLimit ? '#e74c3c' : '#2ecc71'}
        />
      </div>
    </div>
  );
}

function SnapshotCard({ icon, title, image, alt, revealed, onToggle }) {
  const { t } = useDisplayLanguage();
  const ToggleIcon = revealed ? EyeOff : Eye;
  return (
    <div className="glass-panel dashboard-media-card">
      <div className="dashboard-media-heading">
        <h3>{icon}{title}</h3>
      </div>
      {image && revealed ? (
        <img className="dashboard-media-image" src={image} alt={alt} />
      ) : (
        <div className="dashboard-media-placeholder">
          <span>{image ? t('dashboard.media.hidden') : t('dashboard.no_data')}</span>
          {image && <small>{t('dashboard.media.hidden_detail')}</small>}
        </div>
      )}
      <div className="dashboard-media-footer">
        <button type="button" className="dashboard-media-privacy" onClick={onToggle}>
          <ToggleIcon aria-hidden="true" />
          {revealed ? t('dashboard.media.hide') : t('dashboard.media.show')}
        </button>
      </div>
    </div>
  );
}

function StatCard({ icon, title, value, subValue, color, tintTitle }) {
  return (
    <div className="glass-panel dashboard-stat-card" style={{ '--stat-color': color }}>
      <div className="dashboard-stat-icon" aria-hidden="true">{icon}</div>
      <div className="dashboard-stat-header" data-tinted={tintTitle || undefined}>{title}</div>
      <div className="dashboard-stat-value">{value}</div>
      {subValue && (
        <div className="dashboard-stat-subvalue" title={subValue}>
          {subValue}
        </div>
      )}
    </div>
  );
}
