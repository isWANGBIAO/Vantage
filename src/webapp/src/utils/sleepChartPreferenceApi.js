import { fetchBackendJson } from './backendRequest.js';

export const SLEEP_PREFERENCE_TIMEOUT_MS = 5000;

async function requestSleepChartMode(method, mode, signal) {
  const timeout = AbortSignal.timeout(SLEEP_PREFERENCE_TIMEOUT_MS);
  const result = await fetchBackendJson('/api/v1/settings', {
    method,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    retryPolicy: 'none',
    ...(method === 'PUT' ? {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sleep_chart_mode: mode }),
    } : {}),
  });
  return result?.settings?.sleep_chart_mode;
}

export function readSleepChartMode({ signal } = {}) {
  return requestSleepChartMode('GET', undefined, signal);
}

export function writeSleepChartMode(mode) {
  // A chart-only setting does not require reapplying native tray/login/theme.
  return requestSleepChartMode('PUT', mode);
}
