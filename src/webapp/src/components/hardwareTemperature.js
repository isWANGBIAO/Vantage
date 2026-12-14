export function formatTemperature(celsius, t) {
  return Number.isFinite(celsius)
    ? `${Number(celsius.toFixed(1))} °C`
    : t('dashboard.stat.temperature_unavailable');
}
