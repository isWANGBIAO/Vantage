import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarKeyDate, calendarMonth, shiftCalendarMonth } from './activityCalendar.js';
import {
  activityMinuteAtX,
  formatActivityDuration,
  formatActivityTime,
  groupActivityPoints,
  layoutActivityTimeline,
  localActivityDate,
  makeDateWheelStepper,
  minuteOfDay,
  minutePercent,
  normalizeActivityTimeline,
  relatedTimelineIntervals,
  selectableActivityDate,
  stepActivityDate,
  timelineRequestPath,
} from './activityTimeline.js';
import { translate } from '../utils/displayCopy.js';

const date = '2026-04-08';
const response = (activities) => ({ date, status: 'ready', activities });
const activity = (name, start_minute, end_minute, extras = {}) => ({ name, start_minute, end_minute, ...extras });
const present = (start_minute, end_minute) => ({ start_minute, end_minute });

test('date navigation uses calendar days, rejects malformed/future dates and preserves the today endpoint', () => {
  const today = '2028-03-01';
  assert.equal(stepActivityDate(today, -1, today), '2028-02-29');
  assert.equal(stepActivityDate('2028-02-29', 1, today), today);
  assert.equal(stepActivityDate(today, 1, today), today);
  assert.equal(stepActivityDate('0001-01-01', -1, today), '0001-01-01');
  assert.equal(stepActivityDate('2026-01-01', -1, today), '2025-12-31');
  for (const invalid of ['2028-03-02', '2028-02-30', '2027-02-29', '', '20270212', '0000-01-01']) {
    assert.equal(selectableActivityDate(invalid, today), false);
  }
  assert.equal(timelineRequestPath(today, today), '/api/v1/system/activity-timeline');
  assert.equal(timelineRequestPath('2028-02-29', today), '/api/v1/system/activity-timeline?date=2028-02-29');
});

test('date wheel navigates once per detent or trackpad gesture, without momentum cascades', () => {
  const step = makeDateWheelStepper();
  const wheel = (deltaY, timeStamp, deltaMode = 0) => step({ deltaY, timeStamp, deltaMode });
  assert.deepEqual([wheel(-100, 0), wheel(-100, 10), wheel(3, 20, 1)], [-1, -1, 1]);
  assert.deepEqual([wheel(-20, 400), wheel(-20, 410), wheel(-20, 420), wheel(-4, 440)], [0, -1, 0, 0]);
  assert.equal(wheel(-45, 680), -1);
  assert.equal(wheel(50, 690), 1);
});

test('calendar month grid and accessible day names use the selected language and civil dates', () => {
  const en = calendarMonth('2028-02-23', 'en-US');
  assert.equal(en.heading, 'February 2028');
  assert.equal(en.days.length, 29);
  assert.equal(en.weekdays[en.offset], 'Tue');
  assert.equal(en.weekdays[0], 'Sun');
  assert.equal(en.days.at(-1).label, 'Tuesday, February 29, 2028');
  assert.deepEqual(en.days.filter(day => day.weekend).map(day => day.number), [5, 6, 12, 13, 19, 20, 26, 27]);
  const zh = calendarMonth('2028-02-29', 'zh-CN');
  assert.equal(zh.weekdays[zh.offset], '二');
  assert.equal(zh.weekdays[0], '一');
  assert.equal(zh.days[0].date, '2028-02-01');
  assert.match(zh.days[0].label, /星期二/);
  assert.equal(calendarMonth('0001-01-01', 'en-US').days.at(-1).date, '0001-01-31');
});

test('month and year navigation handle leap days and never select a future date', () => {
  const today = '2028-03-02';
  assert.equal(shiftCalendarMonth('2028-01-31', 1, today), '2028-02-29');
  assert.equal(shiftCalendarMonth('2028-02-29', -12, today), '2027-02-28');
  assert.equal(shiftCalendarMonth('2028-02-29', 1, today), today);
  assert.equal(shiftCalendarMonth('2028-03-01', 1, today), '2028-03-01');
  assert.equal(shiftCalendarMonth('2027-12-01', 12, today), '2027-12-01');
  assert.equal(shiftCalendarMonth('0001-01-01', -1, today), '0001-01-01');
});

test('calendar keyboard navigation uses locale weeks, respects date bounds and leaves activation to the browser', () => {
  const move = (date, key, shiftKey = false, language = 'en-US') =>
    calendarKeyDate(date, { key, shiftKey }, '2028-03-01', language);
  assert.equal(move('2028-03-01', 'ArrowLeft'), '2028-02-29');
  assert.equal(move('2028-03-01', 'ArrowDown'), '2028-03-01');
  assert.equal(move('0001-01-01', 'ArrowUp'), '0001-01-01');
  assert.equal(move('2026-03-08', 'ArrowRight'), '2026-03-09');
  assert.equal(move('2028-02-29', 'Home'), '2028-02-27');
  assert.equal(move('2028-02-29', 'Home', false, 'zh-CN'), '2028-02-28');
  assert.equal(move('2028-02-29', 'End'), '2028-03-01');
  assert.equal(move('2028-02-29', 'PageUp', true), '2027-02-28');
  assert.equal(move('2027-12-31', 'PageDown'), '2028-01-31');
  for (const key of ['Escape', 'Enter', ' ', 'Tab']) assert.equal(move('2028-02-29', key), null);
});

test('the timeline uses local calendar dates and the complete 24-hour ruler', () => {
  const time = new Date(2026, 3, 8, 0, 0, 30);
  assert.equal(localActivityDate(time), date);
  assert.equal(minuteOfDay(time), 0.5);
  assert.equal(minutePercent(0), '0%');
  assert.equal(minutePercent(360), '25%');
  assert.equal(minutePercent(1440), '100%');
  assert.equal(formatActivityTime(0), '00:00');
  assert.equal(formatActivityTime(1440), '24:00');
  assert.equal(formatActivityTime(0.5, { seconds: true }), '00:00:30');
});

test('strictly separates unavailable, empty and actually recorded ranges', () => {
  assert.deepEqual(normalizeActivityTimeline(response([]), date),
    { date, status: 'empty', activities: [], activityPoints: [], presence: [], presencePoints: [] });
  for (const payload of [null, {...response([]), date: '2026-04-07' }, { date, status: 'unavailable' },
    response([activity('No start', null, 6)]), response([activity('Bad bounds', 1380, 1480)]),
    response([activity('Bad order', 12, 11)]), response([activity(' ', 9, 10)]),
  ]) {
    assert.deepEqual(normalizeActivityTimeline(payload, date),
      { date, status: 'unavailable', activities: [], activityPoints: [], presence: [], presencePoints: [] });
  }
  assert.deepEqual(normalizeActivityTimeline(response([
    activity('睡眠', 0, 447.5, { kind: 'sleep' }),
    activity(' Evening notes ', 1380, 1440, { kind: 'unsupported' }),
  ]), date), {
    date, status: 'ready', activities: [
      { name: '睡眠', start: 0, end: 447.5, kind: 'sleep' },
      { name: 'Evening notes', start: 1380, end: 1440, kind: null },
    ], activityPoints: [], presence: [], presencePoints: [],
  });
});

test('presence remains independent of the diary and old, malformed, or past-day payloads do not invent spans', () => {
  const presence = [present(1380, 1440), present(0, 0.5), present(3, 2), present('5', 10), present(0, 0.2),
    present(-1, 2), present(1440, 1441), present(600, 630), present(670, 700), null];
  const expected = [{ start: 0, end: 0.5 }, { start: 600, end: 630 }, { start: 670, end: 700 }, { start: 1380, end: 1440 }];
  assert.deepEqual(normalizeActivityTimeline({ ...response([]), presence }, date),
    { date, status: 'empty', activities: [], activityPoints: [], presence: expected, presencePoints: [] });
  assert.deepEqual(normalizeActivityTimeline({ date, status: 'unavailable', presence }, date),
    { date, status: 'unavailable', activities: [], activityPoints: [], presence: expected, presencePoints: [] });
  assert.deepEqual(normalizeActivityTimeline({ date: '2026-04-07', status: 'ready', activities: [], presence }, date).presence, []);
  assert.deepEqual(normalizeActivityTimeline({ ...response([]), presence: {} }, date).presence, []);
  assert.deepEqual(normalizeActivityTimeline(response([]), date).presence, []);
});

test('isolated capture times are strict, distinct, sorted and independent of the diary', () => {
  const presence_points = [123.5, 123.5, '123.5', 0, 1439.5, 1440, -1, NaN, Infinity, null, false];
  const pointPayload = { presence_points, presence: [present(600, 601)] };
  for (const payload of [{ ...response([]), ...pointPayload },
    { date, status: 'unavailable', ...pointPayload },
    { ...response([activity('Invalid', null, 5)]), ...pointPayload },
  ]) {
    const result = normalizeActivityTimeline(payload, date);
    assert.deepEqual(result.presencePoints, [0, 123.5, 1439.5]);
    assert.deepEqual(result.presence, [{ start: 600, end: 601 }]);
  }
  assert.deepEqual(normalizeActivityTimeline({ ...response([]), date: '2026-04-07', ...pointPayload }, date).presencePoints, []);
  assert.deepEqual(normalizeActivityTimeline({ ...response([]), presence_points: {} }, date).presencePoints, []);
  assert.deepEqual(normalizeActivityTimeline(response([]), date).presencePoints, []);
});

test('single-clock diary rows make a point-only day ready without manufacturing activity ranges', () => {
  const activity_points = [
    { name: ' Badge-in ', minute: 0, kind: 'activity' },
    { name: '睡眠', minute: 1439.5, kind: 'sleep' },
    { name: 'At end of day', minute: 1440 },
    { name: 'String time', minute: '100' },
    { name: 'Invalid time', minute: -1 },
    { name: 'No time', minute: null },
    { name: ' ', minute: 100 },
    null,
  ];
  const payload = { ...response([]), activity_points, presence: [present(600, 630)], presence_points: [601] };
  assert.deepEqual(normalizeActivityTimeline(payload, date), {
    date, status: 'ready', activities: [],
    activityPoints: [{ name: 'Badge-in', point: 0, kind: null }, { name: '睡眠', point: 1439.5, kind: 'sleep' }],
    presence: [{ start: 600, end: 630 }], presencePoints: [601],
  });
  assert.equal(normalizeActivityTimeline({ ...payload, activity_points: {} }, date).status, 'empty');
  const unavailable = normalizeActivityTimeline({ ...payload, status: 'unavailable' }, date);
  assert.deepEqual(unavailable.activityPoints, []);
  assert.deepEqual(unavailable.presencePoints, [601]);
  assert.deepEqual(normalizeActivityTimeline({ ...payload, date: '2026-04-07' }, date).activityPoints, []);
});

test('same-clock diary names stay inspectable by one target, with no implied duration or joining across times', () => {
  const [first, shared, later] = groupActivityPoints([
    { name: 'Later', point: 602, kind: null },
    { name: 'A', point: 601, kind: null },
    { name: 'First', point: 1, kind: null },
    { name: 'B', point: 601, kind: null },
    { name: 'A', point: 601, kind: null },
  ]);
  assert.deepEqual([first.point, shared.point, later.point], [1, 601, 602]);
  assert.deepEqual(shared.entries.map(({ name }) => name), ['A', 'B']);
  assert.equal(new Set(shared.entries.map(({ id }) => id)).size, 2);
  assert.equal(shared.start, undefined);
  assert.equal(shared.end, undefined);
  const greenRange = { start: 601, end: 602 };
  const greenSamePoint = { point: 601 };
  const greenLaterPoint = { point: 602 };
  assert.deepEqual(relatedTimelineIntervals(shared, [greenRange, greenSamePoint, greenLaterPoint], 602),
    [greenRange, greenSamePoint]);
  assert.deepEqual(relatedTimelineIntervals(greenRange, [shared, later]), [shared]);
  assert.deepEqual(relatedTimelineIntervals(greenSamePoint, [shared, later]), [shared]);
});

test('pointer overlap is specific to the hovered minute; keyboard focus includes intersecting spans only', () => {
  const activity = { start: 555, end: 600 };
  const atDesk = { start: 570, end: 620 };
  const secondSpan = { start: 590, end: 625 };
  const adjacentlyPresent = { start: 600, end: 660 };
  const presence = [atDesk, secondSpan, adjacentlyPresent];
  const atMinute = (minute) => activityMinuteAtX(25 + minute / 2, 25, 720);
  assert.equal(atMinute(580), 580);
  assert.equal(activityMinuteAtX(25, 25, 0), null);
  assert.deepEqual(relatedTimelineIntervals(activity, presence, atMinute(560)), []);
  assert.deepEqual(relatedTimelineIntervals(activity, presence, atMinute(580)), [atDesk]);
  assert.deepEqual(relatedTimelineIntervals(activity, presence, atMinute(600)), []);
  assert.deepEqual(relatedTimelineIntervals(activity, presence, null), [atDesk, secondSpan]);
  assert.deepEqual(relatedTimelineIntervals(atDesk, [activity], atMinute(610)), []);
  assert.deepEqual(relatedTimelineIntervals(atDesk, [activity], atMinute(580)), [activity]);
});

test('an isolated capture intersects only the exact evidence time and does not invent a range', () => {
  const point = { point: 599.5 };
  const adjacentPoint = { point: 600 };
  const ending = { start: 555, end: 600 };
  const starting = { start: 600, end: 620 };
  // Broad visual hit target can reach across the diary boundary; the actual
  // capture time still decides which diary activity belongs in the tooltip.
  assert.deepEqual(relatedTimelineIntervals(point, [ending, starting], 601), [ending]);
  assert.deepEqual(relatedTimelineIntervals(point, [ending, starting], null), [ending]);
  assert.deepEqual(relatedTimelineIntervals(ending, [point, adjacentPoint], null), [point]);
  assert.deepEqual(relatedTimelineIntervals(ending, [point], 599.4), []);
  assert.deepEqual(relatedTimelineIntervals(adjacentPoint, [ending, starting]), [starting]);
});

test('overlapping or identical intervals get separate targets without merging time gaps', () => {
  const { segments, laneCount } = layoutActivityTimeline(normalizeActivityTimeline(response([
    activity('B', 120, 180), activity('A', 60, 120), activity('B', 120, 180), activity('C', 240, 300),
  ]), date).activities);
  assert.equal(laneCount, 2);
  assert.equal(new Set(segments.map(({ id }) => id)).size, 4);
  assert.deepEqual(segments.map(({ start, end, lane }) => [start, end, lane]), [
    [60, 120, 0], [120, 180, 0], [120, 180, 1], [240, 300, 0],
  ]);
});

test('duration represents the displayed segment, with both languages supported', () => {
  assert.equal(formatActivityDuration(18 * 60 + 30, 19 * 60 + 10, 'en-US'), '40 min');
  assert.equal(formatActivityDuration(1380, 1440, 'en-US'), '1 hr');
  assert.equal(formatActivityDuration(0, 0.5, 'en-US'), '30 sec');
  assert.match(formatActivityDuration(0, 40, 'zh-CN'), /40\s*分钟/u);
  assert.equal(translate('en-US', 'dashboard.activity.sleep'), 'Sleep');
  assert.equal(translate('zh-CN', 'dashboard.activity.sleep'), '睡眠');
  assert.equal(translate('en-US', 'dashboard.activity.presence'), 'At desk');
  assert.equal(translate('zh-CN', 'dashboard.activity.presence'), '在位');
  assert.equal(translate('en-US', 'dashboard.activity.presence_capture_time', { time: '09:59:30' }), 'Captured at 09:59:30');
  assert.equal(translate('zh-CN', 'dashboard.activity.presence_capture_time', { time: '09:59:30' }), '采集于 09:59:30');
});
