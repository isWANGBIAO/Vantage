export const MINUTES_IN_DAY = 24 * 60;

const pad2 = (value) => String(value).padStart(2, '0');

export function localActivityDate(time) {
  return `${String(time.getFullYear()).padStart(4, '0')}-${pad2(time.getMonth() + 1)}-${pad2(time.getDate())}`;
}

const FIRST_DAY = '0001-01-01';
const dateShape = /^\d{4}-\d{2}-\d{2}$/;

export function selectableActivityDate(value, today) {
  if (typeof value !== 'string' || !dateShape.test(value) || value < FIRST_DAY || value > today) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function stepActivityDate(value, direction, today) {
  if (!selectableActivityDate(value, today) || ![-1, 1].includes(direction)) return today;
  if ((value === today && direction > 0) || (value === FIRST_DAY && direction < 0)) return value;
  // A civil date, not 24 elapsed hours: independent of local DST jumps.
  const day = new Date(`${value}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + direction);
  return day.toISOString().slice(0, 10);
}

export function timelineRequestPath(date, today) {
  const path = '/api/v1/system/activity-timeline';
  return date === today ? path : `${path}?date=${encodeURIComponent(date)}`;
}

// A mouse detent is one day. Small high-resolution trackpad events form one
// gesture; accumulate intentional motion and ignore its inertial tail.
export function makeDateWheelStepper() {
  let lastTime = -Infinity;
  let lastSign = 0;
  let sum = 0;
  let consumed = false;
  return ({ deltaY, deltaMode, timeStamp }) => {
    const sign = Math.sign(deltaY);
    if (!sign) return 0;
    if (deltaMode !== 0 || [100, 120].includes(Math.abs(deltaY))) {
      consumed = true;
      lastTime = timeStamp;
      lastSign = sign;
      return sign;
    }
    if (timeStamp - lastTime >= 160 || lastSign !== sign) { sum = 0; consumed = false; }
    lastTime = timeStamp;
    lastSign = sign;
    sum += Math.abs(deltaY);
    if (consumed || sum < 35) return 0;
    consumed = true;
    return sign;
  };
}

export function minuteOfDay(time) {
  return time.getHours() * 60 + time.getMinutes() + time.getSeconds() / 60;
}

function validRange(start, end) {
  return Number.isFinite(start) && Number.isFinite(end)
    && start >= 0 && end <= MINUTES_IN_DAY && start < end;
}

function validPoint(minute) {
  return Number.isFinite(minute) && minute >= 0 && minute < MINUTES_IN_DAY;
}

function normalizePresence(rows) {
  const spans = new Map();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const start = row?.start_minute;
      const end = row?.end_minute;
      if (validRange(start, end) && (spans.get(start) ?? -1) < end) spans.set(start, end);
    }
  }
  return [...spans].sort(([a], [b]) => a - b).map(([start, end]) => ({ start, end }));
}

function normalizePresencePoints(points) {
  if (!Array.isArray(points)) return [];
  return [...new Set(points.filter(validPoint))].sort((a, b) => a - b);
}

function normalizeActivityPoints(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    return name && validPoint(row.minute)
      ? [{ name, point: row.minute, kind: row.kind === 'sleep' ? 'sleep' : null }] : [];
  });
}

export function normalizeActivityTimeline(payload, date) {
  const sameDay = payload?.date === date;
  const presence = sameDay ? normalizePresence(payload?.presence) : [];
  const presencePoints = sameDay ? normalizePresencePoints(payload?.presence_points) : [];
  const unavailable = { date, status: 'unavailable', activities: [], activityPoints: [], presence, presencePoints };
  if (payload?.date !== date || payload?.status !== 'ready' || !Array.isArray(payload.activities)) {
    return unavailable;
  }

  const activities = [];
  for (const row of payload.activities) {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const start = row?.start_minute;
    const end = row?.end_minute;
    if (!name || !validRange(start, end)) return unavailable;
    activities.push({ name, start, end, kind: row.kind === 'sleep' ? 'sleep' : null });
  }
  const activityPoints = normalizeActivityPoints(payload.activity_points);
  return { date, status: activities.length || activityPoints.length ? 'ready' : 'empty',
    activities, activityPoints, presence, presencePoints };
}

export function layoutActivityTimeline(activities) {
  const laneEnds = [];
  const sorted = [...activities].sort((a, b) => a.start - b.start || a.end - b.end);
  const occurrences = new Map();
  const segments = sorted.map((activity) => {
    // Reuse a lane at the exact end boundary; simultaneous records keep separate targets.
    const firstFree = laneEnds.findIndex((end) => end <= activity.start);
    const lane = firstFree < 0 ? laneEnds.length : firstFree;
    laneEnds[lane] = activity.end;
    const identity = JSON.stringify([activity.name, activity.start, activity.end, activity.kind]);
    const occurrence = occurrences.get(identity) || 0;
    occurrences.set(identity, occurrence + 1);
    return { ...activity, lane, id: `${identity}:${occurrence}` };
  });
  return { segments, laneCount: Math.max(laneEnds.length, 1) };
}

export function groupActivityPoints(activityPoints) {
  const groups = new Map();
  for (const entry of activityPoints) {
    if (!groups.has(entry.point)) groups.set(entry.point, new Map());
    const entries = groups.get(entry.point);
    const id = JSON.stringify([entry.point, entry.name, entry.kind]);
    if (!entries.has(id)) entries.set(id, { ...entry, id });
  }
  return [...groups].sort(([a], [b]) => a - b).map(([point, entries]) => ({
    id: `activity-point:${point}`, point, entries: [...entries.values()],
  }));
}

export function minutePercent(minute) {
  return `${minute / MINUTES_IN_DAY * 100}%`;
}

export function activityMinuteAtX(clientX, left, width) {
  if (!Number.isFinite(clientX) || !Number.isFinite(left) || !Number.isFinite(width) || width <= 0) return null;
  return Math.min(MINUTES_IN_DAY, Math.max(0, (clientX - left) / width * MINUTES_IN_DAY));
}

export function relatedTimelineIntervals(primary, candidates, minute = null) {
  const contains = ({ start, end, point }, time) => point !== undefined
    ? point === time : start <= time && time < end;
  // A point button has a larger hit target than its timestamp. Even on either
  // side of that target, only the captured instant can overlap an activity.
  const selectedMinute = primary.point ?? minute;
  if (selectedMinute !== null && !contains(primary, selectedMinute)) return [];
  return candidates.filter((span) => {
    if (selectedMinute !== null) return contains(span, selectedMinute);
    if (span.point !== undefined) return contains(primary, span.point);
    return primary.start < span.end && span.start < primary.end;
  });
}

export function formatActivityTime(minute, { seconds = false } = {}) {
  const wholeSeconds = Math.round(minute * 60);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}${seconds && remainder ? `:${pad2(remainder)}` : ''}`;
}

export function formatActivityDuration(start, end, language) {
  const seconds = Math.round((end - start) * 60);
  const parts = [
    [Math.floor(seconds / 3600), 'hour'],
    [Math.floor((seconds % 3600) / 60), 'minute'],
    [seconds % 60, 'second'],
  ];
  return parts.filter(([value]) => value > 0).map(([value, unit]) => (
    new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
  )).join(' ');
}
