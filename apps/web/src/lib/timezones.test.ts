import {
  buildTimezoneOptions,
  filterTimezoneOptions,
  getSupportedTimezones,
  getUtcOffsetInfo,
} from '@/lib/timezones';
import { describe, expect, it } from 'vitest';

const WINTER_REF_DATE = new Date('2026-01-15T12:00:00.000Z');

describe('timezones utility', () => {
  it('always includes UTC and preserves an extraZone without duplicates', () => {
    const zones = getSupportedTimezones('Asia/Jakarta');
    expect(zones).toContain('UTC');
    expect(zones).toContain('Asia/Jakarta');
    expect(zones.filter((z) => z === 'UTC')).toHaveLength(1);
    expect(zones.filter((z) => z === 'Asia/Jakarta')).toHaveLength(1);

    const withCustom = getSupportedTimezones('Custom/Legacy_Zone');
    expect(withCustom).toContain('Custom/Legacy_Zone');
  });

  it('formats positive, negative, half-hour, quarter-hour, and UTC offsets accurately', () => {
    expect(getUtcOffsetInfo('UTC', WINTER_REF_DATE)).toEqual({
      offsetMinutes: 0,
      offsetLabel: 'UTC+00:00',
    });
    expect(getUtcOffsetInfo('Asia/Jakarta', WINTER_REF_DATE)).toEqual({
      offsetMinutes: 420,
      offsetLabel: 'UTC+07:00',
    });
    expect(getUtcOffsetInfo('America/New_York', WINTER_REF_DATE)).toEqual({
      offsetMinutes: -300,
      offsetLabel: 'UTC-05:00',
    });
    expect(getUtcOffsetInfo('Asia/Kolkata', WINTER_REF_DATE)).toEqual({
      offsetMinutes: 330,
      offsetLabel: 'UTC+05:30',
    });
    expect(getUtcOffsetInfo('Asia/Kathmandu', WINTER_REF_DATE)).toEqual({
      offsetMinutes: 345,
      offsetLabel: 'UTC+05:45',
    });
  });

  it('falls back safely to UTC+00:00 for unrecognized timezone identifiers', () => {
    expect(getUtcOffsetInfo('Invalid/Nonexistent_Zone', WINTER_REF_DATE)).toEqual({
      offsetMinutes: 0,
      offsetLabel: 'UTC+00:00',
    });
  });

  it('sorts options by ascending offsetMinutes and places UTC first at +00:00', () => {
    const options = buildTimezoneOptions(undefined, WINTER_REF_DATE);
    expect(options.length).toBeGreaterThan(100);

    for (let i = 1; i < options.length; i += 1) {
      const prev = options[i - 1];
      const curr = options[i];
      if (!prev || !curr) continue;
      expect(curr.offsetMinutes).toBeGreaterThanOrEqual(prev.offsetMinutes);
    }

    const zeroOffsetZones = options.filter((o) => o.offsetMinutes === 0).map((o) => o.value);
    expect(zeroOffsetZones[0]).toBe('UTC');
  });

  it('filters by region, city with spaces or underscores, and UTC offset tokens', () => {
    const options = buildTimezoneOptions(undefined, WINTER_REF_DATE);

    expect(filterTimezoneOptions(options, 'asia jakarta').map((o) => o.value)).toContain(
      'Asia/Jakarta',
    );
    expect(filterTimezoneOptions(options, 'new york').map((o) => o.value)).toContain(
      'America/New_York',
    );
    expect(filterTimezoneOptions(options, 'utc+7').map((o) => o.value)).toContain('Asia/Jakarta');
    expect(filterTimezoneOptions(options, '-05:00').map((o) => o.value)).toContain(
      'America/New_York',
    );
    expect(filterTimezoneOptions(options, '+05:30').map((o) => o.value)).toContain('Asia/Colombo');
    const withExtra = buildTimezoneOptions('Asia/Kolkata', WINTER_REF_DATE);
    expect(filterTimezoneOptions(withExtra, '+05:30').map((o) => o.value)).toContain(
      'Asia/Kolkata',
    );
    expect(filterTimezoneOptions(options, '')).toHaveLength(options.length);
  });
});
