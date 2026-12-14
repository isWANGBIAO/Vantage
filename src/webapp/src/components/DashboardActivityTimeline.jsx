import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import { fetchBackendJson } from '../utils/backendRequest.js';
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
import './DashboardActivityTimeline.css';

const REFRESH_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const TICKS = [0, 360, 720, 1080, 1440];
const EMPTY_INTERVALS = [];

function useTimelineSnapshot(date, today, isVisible) {
  const [snapshot, setSnapshot] = useState(null);
  const path = timelineRequestPath(date, today);

  useEffect(() => {
    if (!isVisible) return undefined;
    let controller = null;

    function cancel() {
      controller?.abort();
      controller = null;
    }

    async function refresh() {
      if (document.hidden || controller) return;
      const request = new AbortController();
      controller = request;
      try {
        const response = await fetchBackendJson(path, {
          retryPolicy: 'none',
          cache: 'no-store',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });
        if (!request.signal.aborted) setSnapshot(normalizeActivityTimeline(response, date));
      } catch {
        if (!request.signal.aborted) setSnapshot(normalizeActivityTimeline(null, date));
      } finally {
        if (controller === request) controller = null;
      }
    }

    function handleVisibilityChange() {
      if (document.hidden) cancel();
      else void refresh();
    }

    // Keep date feedback immediate, but only read the final historical
    // selection when the user sweeps the wheel through several days.
    const delay = date === today ? null : setTimeout(refresh, 150);
    if (delay === null) void refresh();
    const interval = setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancel();
      clearTimeout(delay);
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [date, path, today, isVisible]);

  return snapshot?.date === date ? snapshot : null;
}

function segmentDetail(activity, language) {
  const start = formatActivityTime(activity.start, { seconds: true });
  const end = formatActivityTime(activity.end, { seconds: true });
  const duration = formatActivityDuration(activity.start, activity.end, language);
  return `${start}–${end}${duration ? ` · ${duration}` : ''}`;
}

function TimelineRuler({ activities, activityPoints, presence, presencePoints, now, language, t }) {
  const { segments, laneCount, diaryPoints, activityEntries, atDesk, capturePoints, presenceEntries, byId } = useMemo(() => {
    const layout = layoutActivityTimeline(activities);
    const segments = layout.segments.map((segment) => ({
      ...segment,
      layer: 'activity',
      label: segment.kind === 'sleep' ? t('dashboard.activity.sleep') : segment.name,
      detail: segmentDetail(segment, language),
    }));
    const atDesk = presence.map((span) => ({
      ...span,
      id: `presence:${span.start}`,
      layer: 'presence',
      label: t('dashboard.activity.presence'),
      detail: segmentDetail(span, language),
    }));
    const diaryGroups = groupActivityPoints(activityPoints);
    const diaryMinutes = new Set(diaryGroups.map(({ point }) => point));
    const captureMinutes = new Set(presencePoints);
    const diaryPoints = diaryGroups.map((group) => {
      const detail = formatActivityTime(group.point, { seconds: true });
      const entries = group.entries.map((entry) => ({
        ...entry,
        layer: 'activity',
        label: entry.kind === 'sleep' ? t('dashboard.activity.sleep') : entry.name,
        detail,
      }));
      return { ...group, layer: 'activity', label: entries.map((entry) => entry.label).join(' · '),
        detail, entries, coincident: captureMinutes.has(group.point) };
    });
    const capturePoints = presencePoints.map((point) => ({
      point,
      id: `presence-point:${point}`,
      layer: 'presence',
      label: t('dashboard.activity.presence'),
      detail: t('dashboard.activity.presence_capture_time', { time: formatActivityTime(point, { seconds: true }) }),
      coincident: diaryMinutes.has(point),
    }));
    const activityEntries = [...segments, ...diaryPoints];
    const presenceEntries = [...atDesk, ...capturePoints];
    return { ...layout, segments, diaryPoints, activityEntries, atDesk, capturePoints, presenceEntries,
      byId: new Map([...activityEntries, ...presenceEntries].map((item) => [item.id, item])) };
  }, [activities, activityPoints, presence, presencePoints, language, t]);
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(null);
  const [pinned, setPinned] = useState(null);
  const hoverTimeout = useRef(null);
  const ruler = useRef(null);
  const track = useRef(null);
  const tooltipId = useId();
  const interaction = [hovered, focused?.id === pinned?.id ? pinned : focused, pinned]
    .find((state) => state && byId.has(state.id));
  const active = byId.get(interaction?.id);
  const related = (entries) => relatedTimelineIntervals(active, entries, interaction.minute)
    .filter((entry) => entry.id !== active.id);
  const tooltipEntries = active ? [
    ...(active.layer === 'activity' ? [active] : []), ...related(activityEntries),
    ...(active.layer === 'presence' ? [active] : related(presenceEntries)),
  ].flatMap((entry) => entry.entries ?? [entry]) : [];
  const hasActive = !!active;

  useEffect(() => () => clearTimeout(hoverTimeout.current), []);
  useEffect(() => {
    if (!hasActive) return undefined;
    const dismiss = (event) => {
      if (event.key !== 'Escape') return;
      clearTimeout(hoverTimeout.current);
      setHovered(null);
      setFocused(null);
      setPinned(null);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [hasActive]);
  useEffect(() => {
    if (!pinned) return undefined;
    const unpinOutside = (event) => {
      if (!ruler.current?.contains(event.target)) setPinned(null);
    };
    document.addEventListener('pointerdown', unpinOutside);
    return () => document.removeEventListener('pointerdown', unpinOutside);
  }, [pinned]);

  function holdHover() {
    clearTimeout(hoverTimeout.current);
  }

  function releaseHover() {
    holdHover();
    // Give the pointer enough time to cross the ruler labels into the tooltip.
    hoverTimeout.current = setTimeout(() => setHovered(null), 220);
  }

  function trackMinute(event) {
    const bounds = track.current?.getBoundingClientRect();
    return bounds ? activityMinuteAtX(event.clientX, bounds.left, bounds.width) : null;
  }

  function buttonProps(segment) {
    const isPoint = segment.point !== undefined;
    const updateHover = (event) => {
      if (event.pointerType === 'touch') return;
      holdHover();
      setHovered({ id: segment.id, minute: trackMinute(event) });
    };
    return {
      type: 'button',
      'data-start-minute': segment.start,
      'data-end-minute': segment.end,
      'data-minute': segment.point,
      'data-coincident': segment.coincident || undefined,
      'aria-label': `${segment.label} · ${segment.detail}`,
      'aria-pressed': pinned?.id === segment.id,
      'aria-describedby': focused?.id === segment.id && active?.id === segment.id ? tooltipId : undefined,
      style: {
        '--activity-start': minutePercent(segment.point ?? segment.start),
        '--activity-width': isPoint ? undefined : minutePercent(segment.end - segment.start),
        '--activity-lane': segment.lane,
      },
      onPointerEnter: updateHover,
      onPointerMove: updateHover,
      onPointerLeave: releaseHover,
      onFocus: () => setFocused({ id: segment.id, minute: null }),
      onBlur: () => setFocused((previous) => previous?.id === segment.id ? null : previous),
      onClick: (event) => {
        const minute = event.detail ? trackMinute(event) : null;
        setPinned((previous) => previous?.id === segment.id ? null : { id: segment.id, minute });
      },
    };
  }

  return (
    <div className="dashboard-activity-ruler" ref={ruler}>
      <div className={`dashboard-activity-track${atDesk.length ? ' has-presence' : ''}`} ref={track} style={{ '--activity-lanes': laneCount }}>
        {atDesk.map((span) => (
          <button key={span.id} className="dashboard-activity-presence" {...buttonProps(span)} />
        ))}
        {segments.map((segment) => (
          <button key={segment.id} className="dashboard-activity-segment" {...buttonProps(segment)} />
        ))}
        {capturePoints.map((point) => (
          <button key={point.id} className="dashboard-activity-presence-point" {...buttonProps(point)} />
        ))}
        {diaryPoints.map((point) => (
          <button key={point.id} className="dashboard-activity-diary-point" {...buttonProps(point)} />
        ))}
        {now !== null && <span className="dashboard-activity-now" style={{ '--activity-now': minutePercent(now) }} aria-hidden="true" />}
      </div>

      <div className="dashboard-activity-ticks" aria-hidden="true">
        {TICKS.map((minute) => (
          <span key={minute} style={{ '--activity-tick': minutePercent(minute) }}>
            {formatActivityTime(minute)}
          </span>
        ))}
      </div>

      {active ? (
        <div
          className="dashboard-activity-tooltip"
          id={tooltipId}
          role="tooltip"
          style={{ '--activity-anchor': minutePercent(active.point ?? interaction.minute ?? (active.start + active.end) / 2) }}
          onPointerEnter={holdHover}
          onPointerLeave={releaseHover}
        >
          {tooltipEntries.map((entry) => (
            <div className="dashboard-activity-tooltip-entry" data-timeline-detail={entry.layer}
              data-timeline-point={entry.point} key={entry.id}>
              <strong>{entry.label}</strong>
              <span>{entry.detail}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ActivityCalendar({ date, today, language, t, onSelect }) {
  const [cursor, setCursor] = useState(date);
  const focusDay = useRef(false);
  const dayButton = useRef(null);
  const instructions = useId();
  const month = cursor.slice(0, 7);
  const { heading, weekdays, offset, days } = useMemo(() => calendarMonth(`${month}-01`, language), [month, language]);

  useLayoutEffect(() => {
    if (focusDay.current) dayButton.current?.focus();
    focusDay.current = false;
  }, [cursor]);

  function handleKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = calendarKeyDate(cursor, event, today, language);
    if (!next) return;
    event.preventDefault();
    if (next === cursor) return;
    focusDay.current = true;
    setCursor(next);
  }

  function navigationButton(name, months, icon) {
    const target = shiftCalendarMonth(cursor, months, today);
    return (
      <button type="button" data-calendar-nav={name} aria-label={t(`dashboard.activity.${name.replace('-', '_')}`)}
        disabled={target === cursor} onClick={() => {
          // Leave focus on the arrow for repeated clicks unless it becomes disabled.
          focusDay.current = shiftCalendarMonth(target, months, today) === target;
          setCursor(target);
        }}>
        {icon}
      </button>
    );
  }

  return (
    <>
      <div className="activity-calendar-heading">
        {navigationButton('previous-year', -12, <ChevronsLeft size="1.15em" aria-hidden="true" />)}
        {navigationButton('previous-month', -1, <ChevronLeft size="1.15em" aria-hidden="true" />)}
        <strong aria-live="polite" aria-atomic="true">{heading}</strong>
        {navigationButton('next-month', 1, <ChevronRight size="1.15em" aria-hidden="true" />)}
        {navigationButton('next-year', 12, <ChevronsRight size="1.15em" aria-hidden="true" />)}
      </div>
      <div className="activity-calendar-days" role="group" aria-label={heading} aria-describedby={instructions} onKeyDown={handleKey}>
        <span id={instructions} hidden>{t('dashboard.activity.calendar_help')}</span>
        {weekdays.map((day) => <span key={day} aria-hidden="true">{day}</span>)}
        {days.map((day) => (
          <button type="button" key={day.date} data-calendar-day={day.date} data-weekend={day.weekend || undefined}
            style={day.number === 1 ? { gridColumnStart: offset + 1 } : undefined}
            aria-label={day.label} aria-current={day.date === today ? 'date' : undefined} aria-pressed={day.date === date}
            tabIndex={day.date === cursor ? 0 : -1} ref={day.date === cursor ? dayButton : undefined}
            disabled={day.date > today} onClick={() => onSelect(day.date)}>
            {day.number}
          </button>
        ))}
      </div>
      <button type="button" data-calendar-nav="today" onClick={() => onSelect(today)}>{t('dashboard.activity.today')}</button>
    </>
  );
}

function TimelineDatePicker({ date, today, onSelect, onStep, language, t, isVisible }) {
  const wheelZone = useRef(null);
  const calendar = useRef(null);
  const calendarId = useId();
  const [open, setOpen] = useState(false);
  const supportsPopover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
  useEffect(() => {
    if (!isVisible) calendar.current?.hidePopover();
  }, [isVisible]);

  useEffect(() => {
    const node = wheelZone.current;
    const nextStep = makeDateWheelStepper();
    const wheel = (event) => {
      if (event.ctrlKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const step = nextStep(event);
      if (step) {
        calendar.current?.hidePopover();
        onStep(step);
      }
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [onStep]);
  const label = useMemo(() => new Intl.DateTimeFormat(language, {
    year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`)), [date, language]);

  function select(value) {
    if (!selectableActivityDate(value, today)) return;
    calendar.current?.hidePopover();
    onSelect(value);
  }

  return (
    <div className="dashboard-activity-nav" role="group" aria-label={t('dashboard.activity.pick_date')}>
      <button type="button" data-activity-nav="previous" aria-label={t('dashboard.activity.prev')}
        disabled={date <= '0001-01-01'} onClick={() => onStep(-1)}>‹</button>
      {supportsPopover && (
        <button type="button" className="dashboard-activity-date" data-activity-date-wheel="" ref={wheelZone}
          title={t('dashboard.activity.date_hint')} aria-label={`${t('dashboard.activity.pick_date')}: ${label}`}
          popoverTarget={calendarId} aria-controls={calendarId} aria-haspopup="dialog" aria-expanded={open}>
          {label}<ChevronDown size="1.1em" aria-hidden="true" />
        </button>
      )}
      <input type="date" data-activity-nav="date" aria-label={t('dashboard.activity.pick_date')}
        className={supportsPopover ? undefined : 'dashboard-activity-date'} ref={supportsPopover ? undefined : wheelZone}
        hidden={supportsPopover} min="0001-01-01" max={today} value={date} onChange={(event) => select(event.target.value)} />
      {supportsPopover && (
        <div ref={calendar} id={calendarId} className="dashboard-activity-calendar" popover="auto"
          role="dialog" aria-label={t('dashboard.activity.pick_date')}
          onBeforeToggle={(event) => setOpen(event.newState === 'open')}
          onToggle={(event) => {
            // beforetoggle prepares the contents; focus only after the browser
            // has made this top-layer surface visible.
            if (event.newState === 'open') {
              event.currentTarget.querySelector('[data-calendar-day][tabindex="0"]')?.focus();
            } else if (isVisible && document.activeElement === document.body) {
              wheelZone.current.focus({ preventScroll: true });
            }
          }}>
          {open && <ActivityCalendar date={date} today={today} language={language} t={t} onSelect={select} />}
        </div>
      )}
      <button type="button" data-activity-nav="next" disabled={date === today}
        aria-label={t('dashboard.activity.next')} onClick={() => onStep(1)}>›</button>
      <button type="button" data-activity-nav="today" disabled={date === today}
        onClick={() => onSelect(today)}>{t('dashboard.activity.today')}</button>
    </div>
  );
}

export default function DashboardActivityTimeline({ time, isVisible }) {
  const { t, effectiveLanguage } = useDisplayLanguage();
  const headingId = useId();
  const today = localActivityDate(time);
  const [pinnedDate, setPinnedDate] = useState(null);
  const date = pinnedDate && pinnedDate < today ? pinnedDate : today;
  const isToday = date === today;
  const onStep = useCallback((direction) => {
    setPinnedDate((previous) => {
      const next = stepActivityDate(previous && previous < today ? previous : today, direction, today);
      return next === today ? null : next;
    });
  }, [today]);
  const now = isToday ? minuteOfDay(time) : null;
  const snapshot = useTimelineSnapshot(date, today, isVisible);
  const status = snapshot?.status || 'loading';

  return (
    <section
      className="glass-panel dashboard-activity-timeline"
      aria-labelledby={headingId}
      data-timeline-state={status}
      data-timeline-date={date}
    >
      <div className="dashboard-activity-heading">
        <h3 id={headingId}>{t(isToday ? 'dashboard.activity.title' : 'dashboard.activity.history_title')}</h3>
        <TimelineDatePicker date={date} today={today} onSelect={(day) => setPinnedDate(day === today ? null : day)}
          onStep={onStep} language={effectiveLanguage} t={t} isVisible={isVisible} />
        {isToday && <span className="dashboard-activity-time">{t('dashboard.activity.now', { time: formatActivityTime(now) })}</span>}
      </div>
      <TimelineRuler key={date} activities={snapshot?.activities || EMPTY_INTERVALS}
        activityPoints={snapshot?.activityPoints || EMPTY_INTERVALS} presence={snapshot?.presence || EMPTY_INTERVALS}
        presencePoints={snapshot?.presencePoints || EMPTY_INTERVALS}
        now={now} language={effectiveLanguage} t={t} />
      {status !== 'ready' ? (
        <div className="dashboard-activity-status" role="status">{t(`dashboard.activity.${status}`)}</div>
      ) : null}
    </section>
  );
}
