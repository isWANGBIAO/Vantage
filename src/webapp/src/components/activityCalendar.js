// The dashboard supplies local civil dates. Do arithmetic at UTC noon so
// navigation won't skip a day on a DST transition, or map years 1–99 to 19xx.
const atNoon = (iso) => new Date(`${iso}T12:00:00Z`);
const isoDay = (date) => date.toISOString().slice(0, 10);
const weekStart = (language) => language.startsWith('zh') ? 1 : 0;

export function calendarMonth(value, language) {
  const day = atNoon(value);
  day.setUTCDate(1);
  const month = day.getUTCMonth();
  const format = (options) => new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' });
  const heading = format({ year: 'numeric', month: 'long' }).format(day);
  const fullDate = format({ dateStyle: 'full' });
  const weekday = format({ weekday: language.startsWith('zh') ? 'narrow' : 'short' });
  const offset = (day.getUTCDay() - weekStart(language) + 7) % 7;
  const weekdays = [];
  const days = [];
  while (day.getUTCMonth() === month) {
    if (days.length < 7) weekdays[(days.length + offset) % 7] = weekday.format(day);
    days.push({
      date: isoDay(day), number: day.getUTCDate(), label: fullDate.format(day),
      weekend: day.getUTCDay() === 0 || day.getUTCDay() === 6,
    });
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return { heading, weekdays, offset, days };
}

export function shiftCalendarMonth(value, months, today) {
  const day = atNoon(value);
  const wanted = day.getUTCDate();
  day.setUTCMonth(day.getUTCMonth() + months, 1);
  if (day.getUTCFullYear() < 1 || day > atNoon(today)) return value;
  const first = new Date(day);
  day.setUTCMonth(day.getUTCMonth() + 1, 0);
  first.setUTCDate(Math.min(wanted, day.getUTCDate()));
  return first > atNoon(today) ? today : isoDay(first);
}

export function calendarKeyDate(value, { key, shiftKey }, today, language) {
  const day = atNoon(value);
  const column = (day.getUTCDay() - weekStart(language) + 7) % 7;
  if (key === 'PageUp' || key === 'PageDown') {
    return shiftCalendarMonth(value, (key === 'PageUp' ? -1 : 1) * (shiftKey ? 12 : 1), today);
  }
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -column, End: 6 - column }[key];
  if (!Number.isInteger(offset)) return null;
  day.setUTCDate(day.getUTCDate() + offset);
  if (day.getUTCFullYear() < 1) return '0001-01-01';
  return day > atNoon(today) ? today : isoDay(day);
}
