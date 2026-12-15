const BASELINE_TIMEZONES = [
  'UTC',
  'Asia/Jakarta',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Makassar',
  'Asia/Jayapura',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
] as const;

export interface TimezoneOption {
  value: string;
  offsetLabel: string;
  offsetMinutes: number;
  searchText: string;
}

export interface UtcOffsetInfo {
  offsetMinutes: number;
  offsetLabel: string;
}

export function formatUtcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(offsetMinutes));
  const hours = Math.floor(abs / 60)
    .toString()
    .padStart(2, '0');
  const minutes = (abs % 60).toString().padStart(2, '0');
  return `UTC${sign}${hours}:${minutes}`;
}

export function getSupportedTimezones(extraZone?: string): string[] {
  let supported: string[] = [];

  if (typeof Intl.supportedValuesOf === 'function') {
    try {
      supported = Intl.supportedValuesOf('timeZone');
    } catch {
      supported = [];
    }
  }

  const zones = new Set<string>([
    'UTC',
    ...(supported.length > 0 ? supported : BASELINE_TIMEZONES),
  ]);
  const trimmedExtra = extraZone?.trim();
  if (trimmedExtra) {
    zones.add(trimmedExtra);
  }

  return Array.from(zones);
}

function computeOffsetMinutesViaParts(timeZone: string, referenceDate: Date): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(referenceDate);
  const lookup = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value;
    return raw ? Number.parseInt(raw, 10) : 0;
  };

  const tzUtcMs = Date.UTC(
    lookup('year'),
    lookup('month') - 1,
    lookup('day'),
    lookup('hour'),
    lookup('minute'),
    lookup('second'),
  );
  const refUtcMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
    referenceDate.getUTCHours(),
    referenceDate.getUTCMinutes(),
    referenceDate.getUTCSeconds(),
  );

  return Math.round((tzUtcMs - refUtcMs) / 60_000);
}

export function getUtcOffsetInfo(
  timeZone: string,
  referenceDate: Date = new Date(),
): UtcOffsetInfo {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'longOffset',
    });
    const tzPart = formatter.formatToParts(referenceDate).find((p) => p.type === 'timeZoneName');
    const rawName = tzPart?.value.trim() ?? '';

    if (rawName === 'GMT' || rawName === 'UTC') {
      return { offsetMinutes: 0, offsetLabel: 'UTC+00:00' };
    }

    const match = /^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(rawName);
    if (match) {
      const sign = match[1] === '-' ? -1 : 1;
      const hours = Number.parseInt(match[2] ?? '0', 10);
      const minutes = Number.parseInt(match[3] ?? '0', 10);
      const offsetMinutes = sign * (hours * 60 + minutes);
      return {
        offsetMinutes,
        offsetLabel: formatUtcOffsetLabel(offsetMinutes),
      };
    }

    const fallbackMinutes = computeOffsetMinutesViaParts(timeZone, referenceDate);
    return {
      offsetMinutes: fallbackMinutes,
      offsetLabel: formatUtcOffsetLabel(fallbackMinutes),
    };
  } catch {
    return { offsetMinutes: 0, offsetLabel: 'UTC+00:00' };
  }
}

function buildTimezoneSearchText(
  value: string,
  offsetLabel: string,
  offsetMinutes: number,
): string {
  const lowerValue = value.toLowerCase();
  const spaceUnderscore = lowerValue.replaceAll('_', ' ');
  const spaceAll = spaceUnderscore.replaceAll('/', ' ');

  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(offsetMinutes));
  const hoursNum = Math.floor(abs / 60);
  const minsNum = abs % 60;
  const hh = hoursNum.toString().padStart(2, '0');
  const mm = minsNum.toString().padStart(2, '0');

  const tokens = new Set<string>([
    lowerValue,
    spaceUnderscore,
    spaceAll,
    offsetLabel.toLowerCase(),
    `gmt${sign}${hh}:${mm}`,
    `${sign}${hh}:${mm}`,
    `${sign}${hoursNum}:${mm}`,
    `utc${sign}${hoursNum}:${mm}`,
    `gmt${sign}${hoursNum}:${mm}`,
  ]);

  if (minsNum === 0) {
    tokens.add(`${sign}${hoursNum}`);
    tokens.add(`${sign}${hh}`);
    tokens.add(`utc${sign}${hoursNum}`);
    tokens.add(`utc${sign}${hh}`);
    tokens.add(`gmt${sign}${hoursNum}`);
    tokens.add(`gmt${sign}${hh}`);
  }

  return Array.from(tokens).join(' ');
}

export function buildTimezoneOptions(
  extraZone?: string,
  referenceDate: Date = new Date(),
): TimezoneOption[] {
  return getSupportedTimezones(extraZone)
    .map((value) => {
      const { offsetMinutes, offsetLabel } = getUtcOffsetInfo(value, referenceDate);
      return {
        value,
        offsetLabel,
        offsetMinutes,
        searchText: buildTimezoneSearchText(value, offsetLabel, offsetMinutes),
      };
    })
    .sort((a, b) => {
      if (a.offsetMinutes !== b.offsetMinutes) {
        return a.offsetMinutes - b.offsetMinutes;
      }
      if (a.value === 'UTC' && b.value !== 'UTC') return -1;
      if (b.value === 'UTC' && a.value !== 'UTC') return 1;
      return a.value.localeCompare(b.value);
    });
}

export function filterTimezoneOptions(
  options: readonly TimezoneOption[],
  query: string,
): TimezoneOption[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [...options];
  }

  const tokens = normalized.split(/\s+/).filter(Boolean);
  return options.filter((option) => tokens.every((token) => option.searchText.includes(token)));
}
