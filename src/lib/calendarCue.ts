export type CalendarSourceType = 'ics_url' | 'ics_file' | 'windows_outlook';

export type CalendarCueMode = 'notify' | 'auto_with_call' | 'auto_all_busy';

export type CalendarBusyStatus = 'busy' | 'tentative' | 'oof';

export interface CalendarEventItem {
  id: string;
  title: string;
  isGenericBusy: boolean;
  startMs: number;
  endMs: number;
  busyStatus: CalendarBusyStatus;
  source: CalendarSourceType;
}

export interface CalendarCueSettings {
  enabled: boolean;
  sourceType: CalendarSourceType;
  icsUrl: string;
  icsFileName: string;
  cueMode: CalendarCueMode;
  autoStopOnBlockEnd: boolean;
  leadMinutes: number;
}

export interface CalendarCueEvaluation {
  activeEvent: CalendarEventItem | null;
  upcomingEvent: CalendarEventItem | null;
  minutesUntilNext: number | null;
}

const SETTINGS_STORAGE_KEY = 'recorder_flow_calendar_cue_settings_v1';
const EVENTS_CACHE_KEY = 'recorder_flow_calendar_cue_events_v1';
const LOCAL_ICS_TEXT_KEY = 'recorder_flow_calendar_local_ics_v1';

export const DEFAULT_CALENDAR_CUE_SETTINGS: CalendarCueSettings = {
  enabled: false,
  sourceType: 'ics_url',
  icsUrl: '',
  icsFileName: '',
  cueMode: 'notify',
  autoStopOnBlockEnd: true,
  leadMinutes: 2,
};

export function loadCalendarCueSettings(): CalendarCueSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CALENDAR_CUE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<CalendarCueSettings>;
    const sourceType: CalendarSourceType =
      parsed.sourceType === 'ics_file' || parsed.sourceType === 'windows_outlook' || parsed.sourceType === 'ics_url'
        ? parsed.sourceType
        : 'ics_url';
    const cueMode: CalendarCueMode =
      parsed.cueMode === 'auto_with_call' || parsed.cueMode === 'auto_all_busy' || parsed.cueMode === 'notify'
        ? parsed.cueMode
        : 'notify';
    return {
      enabled: Boolean(parsed.enabled),
      sourceType,
      icsUrl: typeof parsed.icsUrl === 'string' ? parsed.icsUrl : '',
      icsFileName: typeof parsed.icsFileName === 'string' ? parsed.icsFileName : '',
      cueMode,
      autoStopOnBlockEnd: parsed.autoStopOnBlockEnd !== false,
      leadMinutes: typeof parsed.leadMinutes === 'number' && parsed.leadMinutes >= 0 && parsed.leadMinutes <= 15
        ? Math.round(parsed.leadMinutes)
        : 2,
    };
  } catch {
    return { ...DEFAULT_CALENDAR_CUE_SETTINGS };
  }
}

export function saveCalendarCueSettings(settings: CalendarCueSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadCachedCalendarEvents(): CalendarEventItem[] {
  try {
    const raw = localStorage.getItem(EVENTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CalendarEventItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.startMs === 'number' &&
        typeof item.endMs === 'number'
    );
  } catch {
    return [];
  }
}

export function saveCachedCalendarEvents(events: CalendarEventItem[]): void {
  try {
    localStorage.setItem(EVENTS_CACHE_KEY, JSON.stringify(events.slice(0, 200)));
  } catch {
    // Ignore storage quota issues
  }
}

export function saveLocalIcsContent(icsText: string): void {
  try {
    if (!icsText) {
      localStorage.removeItem(LOCAL_ICS_TEXT_KEY);
      return;
    }
    // Cap browser-cached ICS text to 1.5MB
    localStorage.setItem(LOCAL_ICS_TEXT_KEY, icsText.slice(0, 1_500_000));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadLocalIcsContent(): string {
  try {
    return localStorage.getItem(LOCAL_ICS_TEXT_KEY) || '';
  } catch {
    return '';
  }
}

const GENERIC_BUSY_RE = /^(|busy|tentative|private|private appointment|out of office|oof|working elsewhere|blocked|unavailable|no title)$/i;

export function isGenericBusyTitle(title: string): boolean {
  return GENERIC_BUSY_RE.test(title.trim());
}

export function formatCalendarDisplayLabel(event: CalendarEventItem): string {
  if (event.isGenericBusy || isGenericBusyTitle(event.title)) {
    return event.busyStatus === 'tentative' ? 'Tentative block' : 'Busy block';
  }
  return event.title.trim();
}

export function formatTimeRange(startMs: number, endMs: number): string {
  const fmt = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${fmt.format(new Date(startMs))} – ${fmt.format(new Date(endMs))}`;
}

// Common Windows TZID -> IANA timezone mapping for Microsoft 365 / Exchange ICS feeds
const WINDOWS_TZ_TO_IANA: Record<string, string> = {
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'E. Europe Standard Time': 'Europe/Bucharest',
  'FLE Standard Time': 'Europe/Kiev',
  'GTB Standard Time': 'Europe/Athens',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'Newfoundland Standard Time': 'America/St_Johns',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'SA Pacific Standard Time': 'America/Bogota',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'India Standard Time': 'Asia/Kolkata',
  'Singapore Standard Time': 'Asia/Singapore',
  'China Standard Time': 'Asia/Shanghai',
  'Taipei Standard Time': 'Asia/Taipei',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'Cen. Australia Standard Time': 'Australia/Adelaide',
  'W. Australia Standard Time': 'Australia/Perth',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Arabian Standard Time': 'Asia/Dubai',
  'Israel Standard Time': 'Asia/Jerusalem',
  'South Africa Standard Time': 'Africa/Johannesburg',
};

function resolveIanaTimeZone(rawTzid?: string): string | null {
  if (!rawTzid) return null;
  const cleaned = rawTzid.replace(/^"|"$/g, '').trim();
  if (!cleaned) return null;
  const mapped = WINDOWS_TZ_TO_IANA[cleaned] || cleaned;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: mapped });
    return mapped;
  } catch {
    return null;
  }
}

function zonedWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string
): number {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(new Date(utcGuess));
    const lookup: Record<string, number> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        lookup[part.type] = Number(part.value);
      }
    }
    const tzHour = lookup.hour === 24 ? 0 : lookup.hour;
    const asUtc = Date.UTC(
      lookup.year,
      (lookup.month || 1) - 1,
      lookup.day || 1,
      tzHour || 0,
      lookup.minute || 0,
      lookup.second || 0
    );
    const offsetMs = asUtc - utcGuess;
    return utcGuess - offsetMs;
  } catch {
    return new Date(year, month - 1, day, hour, minute, second).getTime();
  }
}

interface ParsedIcsDate {
  ms: number;
  isAllDay: boolean;
}

function parseIcsDateValue(rawValue: string, params: Record<string, string>): ParsedIcsDate | null {
  const value = rawValue.trim();
  if (!value) return null;

  const isDateOnly = params.VALUE?.toUpperCase() === 'DATE' || /^\d{8}$/.test(value);
  if (isDateOnly) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    if (!m) return null;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
    return { ms: dt.getTime(), isAllDay: true };
  }

  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const isUtc = Boolean(m[7]);

  if (isUtc) {
    return { ms: Date.UTC(year, month - 1, day, hour, minute, second), isAllDay: false };
  }

  const ianaTz = resolveIanaTimeZone(params.TZID);
  if (ianaTz) {
    return {
      ms: zonedWallTimeToUtcMs(year, month, day, hour, minute, second, ianaTz),
      isAllDay: false,
    };
  }

  // Floating local time
  return {
    ms: new Date(year, month - 1, day, hour, minute, second).getTime(),
    isAllDay: false,
  };
}

function parseIcsDurationMs(raw: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(raw.trim());
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const weeks = Number(m[2] || 0);
  const days = Number(m[3] || 0);
  const hours = Number(m[4] || 0);
  const minutes = Number(m[5] || 0);
  const seconds = Number(m[6] || 0);
  const totalSec = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds;
  return sign * totalSec * 1000;
}

function unescapeIcsText(raw: string): string {
  return raw
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .replace(/\s+/g, ' ')
    .trim();
}

const ICAL_WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function expandRecurringStarts(
  baseStartMs: number,
  rruleRaw: string,
  exdates: Set<number>,
  windowStartMs: number,
  windowEndMs: number
): number[] {
  const parts: Record<string, string> = {};
  for (const token of rruleRaw.split(';')) {
    const idx = token.indexOf('=');
    if (idx > 0) {
      parts[token.slice(0, idx).toUpperCase()] = token.slice(idx + 1).toUpperCase();
    }
  }

  const freq = parts.FREQ;
  if (freq !== 'DAILY' && freq !== 'WEEKLY') {
    return baseStartMs >= windowStartMs && baseStartMs <= windowEndMs ? [baseStartMs] : [];
  }

  const interval = Math.max(1, Number(parts.INTERVAL || 1) || 1);
  const countLimit = parts.COUNT ? Math.max(1, Number(parts.COUNT) || 1) : Infinity;
  let untilMs = Infinity;
  if (parts.UNTIL) {
    const parsedUntil = parseIcsDateValue(parts.UNTIL, {});
    if (parsedUntil) {
      untilMs = parsedUntil.isAllDay ? parsedUntil.ms + 24 * 3600 * 1000 - 1 : parsedUntil.ms;
    }
  }

  const effectiveEnd = Math.min(windowEndMs, untilMs);
  if (baseStartMs > effectiveEnd) return [];

  const results: number[] = [];
  const dayMs = 24 * 3600 * 1000;
  const baseDate = new Date(baseStartMs);
  const baseHours = baseDate.getHours();
  const baseMinutes = baseDate.getMinutes();
  const baseSeconds = baseDate.getSeconds();

  const isExcluded = (candidateMs: number): boolean => {
    for (const ex of exdates) {
      if (Math.abs(ex - candidateMs) < 90_000) return true;
    }
    return false;
  };

  if (freq === 'DAILY') {
    let generatedCount = 0;
    const stepDays = interval;
    let startOffsetDays = 0;
    if (countLimit === Infinity && baseStartMs < windowStartMs - dayMs) {
      const diffDays = Math.floor((windowStartMs - baseStartMs) / (stepDays * dayMs));
      startOffsetDays = Math.max(0, diffDays * stepDays);
    }

    for (let d = startOffsetDays; d <= startOffsetDays + 4000; d += stepDays) {
      const cand = new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate() + d,
        baseHours,
        baseMinutes,
        baseSeconds
      ).getTime();
      if (cand > effectiveEnd) break;
      generatedCount++;
      if (generatedCount > countLimit) break;
      if (cand >= windowStartMs && !isExcluded(cand)) {
        results.push(cand);
      }
      if (results.length >= 40) break;
    }
    return results;
  }

  // WEEKLY
  const byDays = parts.BYDAY
    ? parts.BYDAY.split(',')
        .map((d) => ICAL_WEEKDAY_MAP[d.replace(/^[+-]?\d+/, '')])
        .filter((d) => typeof d === 'number')
    : [baseDate.getDay()];
  const sortedDays = Array.from(new Set(byDays)).sort((a, b) => a - b);

  // Start from Sunday of baseDate's week
  const week0Sunday = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() - baseDate.getDay(),
    baseHours,
    baseMinutes,
    baseSeconds
  );

  let startWeek = 0;
  if (countLimit === Infinity && baseStartMs < windowStartMs - 7 * dayMs) {
    const weeksDiff = Math.floor((windowStartMs - week0Sunday.getTime()) / (interval * 7 * dayMs));
    startWeek = Math.max(0, weeksDiff * interval);
  }

  let generatedCount = 0;
  for (let w = startWeek; w <= startWeek + 600; w += interval) {
    for (const dow of sortedDays) {
      const cand = new Date(
        week0Sunday.getFullYear(),
        week0Sunday.getMonth(),
        week0Sunday.getDate() + w * 7 + dow,
        baseHours,
        baseMinutes,
        baseSeconds
      ).getTime();
      if (cand < baseStartMs) continue;
      if (cand > effectiveEnd) return results;
      generatedCount++;
      if (generatedCount > countLimit) return results;
      if (cand >= windowStartMs && !isExcluded(cand)) {
        results.push(cand);
      }
      if (results.length >= 40) return results;
    }
  }

  return results;
}

export function parseIcsCalendar(
  rawIcs: string,
  source: CalendarSourceType,
  nowMs: number = Date.now()
): CalendarEventItem[] {
  if (!rawIcs || !rawIcs.includes('BEGIN:VCALENDAR')) return [];

  // RFC 5545 line unfolding (CRLF or LF followed by a single space or horizontal tab)
  const unfolded = rawIcs.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const windowStartMs = nowMs - 4 * 3600 * 1000;
  const windowEndMs = nowMs + 36 * 3600 * 1000;
  const maxMeetingDurationMs = 6 * 3600 * 1000; // Skip >6h blocks so full-day OOO/WFH blocks don't trigger meeting cues

  const events: CalendarEventItem[] = [];
  let inEvent = false;
  let props: Array<{ name: string; params: Record<string, string>; value: string }> = [];

  const flushEvent = () => {
    let uid = '';
    let summary = '';
    let dtStart: ParsedIcsDate | null = null;
    let dtEnd: ParsedIcsDate | null = null;
    let durationMs: number | null = null;
    let transp = '';
    let msBusyStatus = '';
    let status = '';
    let rrule = '';
    const exdates = new Set<number>();

    for (const p of props) {
      switch (p.name) {
        case 'UID':
          uid = p.value.trim();
          break;
        case 'SUMMARY':
          summary = unescapeIcsText(p.value);
          break;
        case 'DTSTART':
          dtStart = parseIcsDateValue(p.value, p.params);
          break;
        case 'DTEND':
          dtEnd = parseIcsDateValue(p.value, p.params);
          break;
        case 'DURATION':
          durationMs = parseIcsDurationMs(p.value);
          break;
        case 'TRANSP':
          transp = p.value.trim().toUpperCase();
          break;
        case 'X-MICROSOFT-CDO-BUSYSTATUS':
          msBusyStatus = p.value.trim().toUpperCase();
          break;
        case 'STATUS':
          status = p.value.trim().toUpperCase();
          break;
        case 'RRULE':
          rrule = p.value.trim();
          break;
        case 'EXDATE': {
          for (const part of p.value.split(',')) {
            const parsed = parseIcsDateValue(part, p.params);
            if (parsed) exdates.add(parsed.ms);
          }
          break;
        }
        default:
          break;
      }
    }

    if (!dtStart || dtStart.isAllDay) return;
    if (status === 'CANCELLED') return;
    if (transp === 'TRANSPARENT' || msBusyStatus === 'FREE') return;

    const computedDurationMs = dtEnd
      ? dtEnd.ms - dtStart.ms
      : durationMs && durationMs > 0
      ? durationMs
      : 30 * 60 * 1000;

    if (computedDurationMs < 5 * 60 * 1000 || computedDurationMs > maxMeetingDurationMs) {
      return;
    }

    const busyStatus: CalendarBusyStatus =
      msBusyStatus === 'TENTATIVE' || status === 'TENTATIVE'
        ? 'tentative'
        : msBusyStatus === 'OOF'
        ? 'oof'
        : 'busy';

    const starts = rrule
      ? expandRecurringStarts(dtStart.ms, rrule, exdates, windowStartMs - computedDurationMs, windowEndMs)
      : [dtStart.ms];

    const cleanTitle = summary || 'Busy';
    const generic = isGenericBusyTitle(cleanTitle);

    for (const startMs of starts) {
      const endMs = startMs + computedDurationMs;
      if (endMs < windowStartMs || startMs > windowEndMs) continue;
      events.push({
        id: `${uid || 'evt'}_${startMs}`,
        title: cleanTitle,
        isGenericBusy: generic,
        startMs,
        endMs,
        busyStatus,
        source,
      });
    }
  };

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      props = [];
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent) flushEvent();
      inEvent = false;
      props = [];
      continue;
    }
    if (!inEvent || !line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const header = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const [rawName, ...paramParts] = header.split(';');
    const name = rawName.trim().toUpperCase();
    const params: Record<string, string> = {};
    for (const part of paramParts) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        params[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim();
      }
    }
    props.push({ name, params, value });
  }

  // Deduplicate and sort chronologically
  const seen = new Map<string, CalendarEventItem>();
  for (const ev of events) {
    const key = `${ev.startMs}_${ev.endMs}_${ev.title}`;
    if (!seen.has(key)) seen.set(key, ev);
  }
  return Array.from(seen.values()).sort((a, b) => a.startMs - b.startMs);
}

export function evaluateCalendarCue(
  events: CalendarEventItem[],
  nowMs: number = Date.now(),
  leadMinutes: number = 2
): CalendarCueEvaluation {
  const leadMs = Math.max(0, leadMinutes) * 60 * 1000;
  let activeEvent: CalendarEventItem | null = null;
  let upcomingEvent: CalendarEventItem | null = null;

  for (const ev of events) {
    // Active if within [start - leadMs, end)
    if (nowMs >= ev.startMs - leadMs && nowMs < ev.endMs) {
      if (!activeEvent || ev.startMs > activeEvent.startMs) {
        activeEvent = ev;
      }
    } else if (ev.startMs > nowMs) {
      if (!upcomingEvent || ev.startMs < upcomingEvent.startMs) {
        upcomingEvent = ev;
      }
    }
  }

  const minutesUntilNext = upcomingEvent
    ? Math.max(1, Math.round((upcomingEvent.startMs - nowMs) / 60_000))
    : null;

  return {
    activeEvent,
    upcomingEvent,
    minutesUntilNext,
  };
}
