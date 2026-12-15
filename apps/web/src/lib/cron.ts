export interface CronPreset {
  label: string;
  expression: string;
}

export const BACKUP_CRON_PRESETS: readonly CronPreset[] = [
  { label: 'Daily 02:00', expression: '0 2 * * *' },
  { label: 'Every 6h', expression: '0 */6 * * *' },
  { label: 'Every 12h', expression: '0 */12 * * *' },
  { label: 'Weekly Sun 03:00', expression: '0 3 * * 0' },
  { label: 'Monthly 1st 03:00', expression: '0 3 1 * *' },
] as const;

export const TASK_CRON_PRESETS: readonly CronPreset[] = [
  { label: 'Every minute', expression: '* * * * *' },
  { label: 'Every 5 min', expression: '*/5 * * * *' },
  { label: 'Hourly', expression: '0 * * * *' },
  { label: 'Daily 00:00', expression: '0 0 * * *' },
  { label: 'Daily 02:00', expression: '0 2 * * *' },
  { label: 'Weekly Sun 03:00', expression: '0 3 * * 0' },
] as const;

export interface ParsedCron {
  valid: boolean;
  error?: string;
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  rawFields: [string, string, string, string, string];
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MONTH_NAMES = [
  '',
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseField(
  token: string,
  min: number,
  max: number,
  label: string,
  allowSevenAsSunday = false,
): { values?: Set<number>; error?: string } {
  const out = new Set<number>();
  const parts = token.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      return { error: `Empty segment in ${label} field.` };
    }

    const [rawRange, stepPart, ...extraSlashes] = part.split('/');
    const rangePart = rawRange ?? '';
    if (extraSlashes.length > 0 || !rangePart) {
      return { error: `Invalid step syntax "${part}" in ${label} field.` };
    }

    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) {
        return { error: `Step "${stepPart}" in ${label} must be a positive integer.` };
      }
      step = Number(stepPart);
      if (step < 1) {
        return { error: `Step in ${label} must be at least 1.` };
      }
    }

    let start = min;
    let end = max;
    const upperBound = allowSevenAsSunday ? 7 : max;

    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [sStr, eStr, ...extraDash] = rangePart.split('-');
      if (extraDash.length > 0 || !sStr || !eStr || !/^\d+$/.test(sStr) || !/^\d+$/.test(eStr)) {
        return { error: `Invalid range "${rangePart}" in ${label} field.` };
      }
      start = Number(sStr);
      end = Number(eStr);
      if (start < min || start > upperBound || end < min || end > upperBound) {
        return { error: `${label} values must be between ${min} and ${max}.` };
      }
      if (start > end) {
        return { error: `Range start (${start}) cannot exceed end (${end}) in ${label}.` };
      }
    } else {
      if (!/^\d+$/.test(rangePart)) {
        return { error: `Invalid value "${rangePart}" in ${label} field.` };
      }
      start = Number(rangePart);
      if (start < min || start > upperBound) {
        return { error: `${label} must be between ${min} and ${max}.` };
      }
      end = stepPart !== undefined ? max : start;
    }

    for (let v = start; v <= end; v += step) {
      out.add(allowSevenAsSunday && v === 7 ? 0 : v);
    }
  }

  if (out.size === 0) {
    return { error: `No valid values in ${label} field.` };
  }
  return { values: out };
}

export function parseCronExpression(expr: string): ParsedCron {
  const empty = new Set<number>();
  const trimmed = expr.trim();
  const fields = trimmed.split(/\s+/).filter(Boolean);

  if (fields.length !== 5) {
    return {
      valid: false,
      error: 'Expected 5 space-separated fields: minute hour day month weekday.',
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      rawFields: ['*', '*', '*', '*', '*'],
    };
  }

  const [mRaw, hRaw, domRaw, monRaw, dowRaw] = fields as [string, string, string, string, string];
  const m = parseField(mRaw, 0, 59, 'Minute');
  if (m.error || !m.values) {
    return {
      valid: false,
      error: m.error,
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      rawFields: [mRaw, hRaw, domRaw, monRaw, dowRaw],
    };
  }
  const h = parseField(hRaw, 0, 23, 'Hour');
  if (h.error || !h.values) {
    return {
      valid: false,
      error: h.error,
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      rawFields: [mRaw, hRaw, domRaw, monRaw, dowRaw],
    };
  }
  const dom = parseField(domRaw, 1, 31, 'Day of month');
  if (dom.error || !dom.values) {
    return {
      valid: false,
      error: dom.error,
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      rawFields: [mRaw, hRaw, domRaw, monRaw, dowRaw],
    };
  }
  const mon = parseField(monRaw, 1, 12, 'Month');
  if (mon.error || !mon.values) {
    return {
      valid: false,
      error: mon.error,
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      rawFields: [mRaw, hRaw, domRaw, monRaw, dowRaw],
    };
  }
  const dow = parseField(dowRaw, 0, 6, 'Day of week', true);
  if (dow.error || !dow.values) {
    return {
      valid: false,
      error: dow.error,
      minutes: empty,
      hours: empty,
      daysOfMonth: empty,
      months: empty,
      daysOfWeek: empty,
      rawFields: [mRaw, hRaw, domRaw, monRaw, dowRaw],
    };
  }

  return {
    valid: true,
    minutes: m.values,
    hours: h.values,
    daysOfMonth: dom.values,
    months: mon.values,
    daysOfWeek: dow.values,
    rawFields: [mRaw, hRaw, domRaw, monRaw, dowRaw],
  };
}

function formatWeekdays(dowRaw: string, dow: Set<number>): string {
  if (dowRaw === '1-5') return 'Monday–Friday';
  if (dowRaw === '0,6' || dowRaw === '6,0') return 'weekends';
  const sorted = Array.from(dow).sort((a, b) => a - b);
  const firstDay = sorted[0];
  if (sorted.length === 1 && firstDay !== undefined) {
    return `every ${WEEKDAY_NAMES[firstDay] ?? String(firstDay)}`;
  }
  return sorted.map((d) => WEEKDAY_NAMES[d]?.slice(0, 3) ?? String(d)).join(', ');
}

function formatDayOrdinal(day: number): string {
  if (day >= 11 && day <= 13) return `${day}th`;
  const rem = day % 10;
  if (rem === 1) return `${day}st`;
  if (rem === 2) return `${day}nd`;
  if (rem === 3) return `${day}rd`;
  return `${day}th`;
}

export function describeCron(expr: string, timezone = 'UTC'): string {
  const parsed = parseCronExpression(expr);
  if (!parsed.valid) {
    return parsed.error ?? 'Invalid cron expression.';
  }

  const [mRaw, hRaw, domRaw, monRaw, dowRaw] = parsed.rawFields;
  const tz = timezone.trim() || 'UTC';
  const everyDay = domRaw === '*' && monRaw === '*' && dowRaw === '*';

  if (mRaw === '*' && hRaw === '*' && everyDay) {
    return 'Runs every minute';
  }

  if (/^\*\/(\d+)$/.test(mRaw) && hRaw === '*' && everyDay) {
    const n = Number(mRaw.slice(2));
    return n === 1 ? 'Runs every minute' : `Runs every ${n} minutes`;
  }

  if (/^\d+$/.test(mRaw) && hRaw === '*' && everyDay) {
    return `Runs every hour at :${pad2(Number(mRaw))}`;
  }

  if (/^\d+$/.test(mRaw) && /^\*\/(\d+)$/.test(hRaw) && everyDay) {
    const step = Number(hRaw.slice(2));
    const min = pad2(Number(mRaw));
    return step === 1
      ? `Runs every hour at :${min}`
      : `Runs every ${step} hours at :${min} (${tz})`;
  }

  const isExactTime = /^\d+$/.test(mRaw) && /^\d+$/.test(hRaw);
  const timeStr = isExactTime ? `${pad2(Number(hRaw))}:${pad2(Number(mRaw))} ${tz}` : '';

  if (isExactTime && everyDay) {
    return `Runs every day at ${timeStr}`;
  }

  if (isExactTime && domRaw === '*' && monRaw === '*' && dowRaw !== '*') {
    return `Runs ${formatWeekdays(dowRaw, parsed.daysOfWeek)} at ${timeStr}`;
  }

  if (isExactTime && domRaw !== '*' && /^\d+$/.test(domRaw) && monRaw === '*' && dowRaw === '*') {
    return `Runs on the ${formatDayOrdinal(Number(domRaw))} of every month at ${timeStr}`;
  }

  if (isExactTime && /^\d+$/.test(domRaw) && /^\d+$/.test(monRaw) && dowRaw === '*') {
    const monthName = MONTH_NAMES[Number(monRaw)] ?? monRaw;
    return `Runs every year on ${monthName} ${Number(domRaw)} at ${timeStr}`;
  }

  // Fallback structured summary for complex cron expressions
  const segments: string[] = [];
  if (isExactTime) {
    segments.push(`At ${timeStr}`);
  } else {
    segments.push(`Min ${mRaw}`, `Hour ${hRaw} (${tz})`);
  }
  if (domRaw !== '*') segments.push(`Day ${domRaw}`);
  if (monRaw !== '*') segments.push(`Month ${monRaw}`);
  if (dowRaw !== '*') segments.push(`Weekday ${formatWeekdays(dowRaw, parsed.daysOfWeek)}`);

  return `Runs ${segments.join(' · ')}`;
}

function getZonedParts(
  date: Date,
  timezone: string,
): {
  minute: number;
  hour: number;
  day: number;
  month: number;
  weekday: number;
} {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    minute: 'numeric',
    hour: 'numeric',
    day: 'numeric',
    month: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(date);
  const readNum = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wdStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    minute: readNum('minute'),
    hour: readNum('hour') % 24,
    day: readNum('day'),
    month: readNum('month'),
    weekday: wdMap[wdStr] ?? 0,
  };
}

/**
 * Computes the next matching run timestamp for a 5-field cron expression in the given IANA timezone.
 */
export function getNextCronRun(expr: string, timezone = 'UTC', fromDate = new Date()): Date | null {
  const parsed = parseCronExpression(expr);
  if (!parsed.valid) return null;

  let safeTz = timezone.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: safeTz }).format(fromDate);
  } catch {
    safeTz = 'UTC';
  }

  const domWild = parsed.rawFields[2] === '*';
  const dowWild = parsed.rawFields[4] === '*';

  // Start at the next full minute
  const cursor = new Date(fromDate.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  // Search up to 366 days ahead, jumping by hour/day when coarse fields don't match
  const maxTimestamp = cursor.getTime() + 366 * 24 * 60 * 60 * 1000;
  let guard = 0;

  while (cursor.getTime() <= maxTimestamp && guard < 600000) {
    guard++;
    const z = getZonedParts(cursor, safeTz);

    if (!parsed.months.has(z.month)) {
      cursor.setTime(cursor.getTime() + 24 * 60 * 60 * 1000);
      continue;
    }

    const domMatch = parsed.daysOfMonth.has(z.day);
    const dowMatch = parsed.daysOfWeek.has(z.weekday);
    const dayMatches =
      domWild && dowWild ? true : domWild ? dowMatch : dowWild ? domMatch : domMatch || dowMatch;

    if (!dayMatches) {
      // Jump to near midnight / next day by advancing hours safely
      const hoursLeft = Math.max(1, 24 - z.hour);
      cursor.setTime(cursor.getTime() + hoursLeft * 60 * 60 * 1000 - z.minute * 60 * 1000);
      continue;
    }

    if (!parsed.hours.has(z.hour)) {
      cursor.setTime(cursor.getTime() + (60 - z.minute) * 60 * 1000);
      continue;
    }

    if (!parsed.minutes.has(z.minute)) {
      cursor.setTime(cursor.getTime() + 60 * 1000);
      continue;
    }

    return cursor;
  }

  return null;
}

export function formatCronNextRun(
  expr: string,
  timezone = 'UTC',
  fromDate = new Date(),
): string | null {
  const next = getNextCronRun(expr, timezone, fromDate);
  if (!next) return null;

  let safeTz = timezone.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: safeTz }).format(next);
  } catch {
    safeTz = 'UTC';
  }

  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(next);

  return `${formatted} (${safeTz})`;
}
