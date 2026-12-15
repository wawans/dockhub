import { describe, expect, it } from 'vitest';
import { describeCron, formatCronNextRun, getNextCronRun, parseCronExpression } from './cron';

describe('cron parser & human-readable formatter', () => {
  it('describes common cron schedules accurately in the Control Plane timezone', () => {
    expect(describeCron('* * * * *', 'Asia/Jakarta')).toBe('Runs every minute');
    expect(describeCron('*/5 * * * *', 'Asia/Jakarta')).toBe('Runs every 5 minutes');
    expect(describeCron('0 * * * *', 'Asia/Jakarta')).toBe('Runs every hour at :00');
    expect(describeCron('0 */6 * * *', 'Asia/Jakarta')).toBe(
      'Runs every 6 hours at :00 (Asia/Jakarta)',
    );
    expect(describeCron('0 2 * * *', 'Asia/Jakarta')).toBe('Runs every day at 02:00 Asia/Jakarta');
    expect(describeCron('30 3 * * 0', 'UTC')).toBe('Runs every Sunday at 03:30 UTC');
    expect(describeCron('0 9 * * 1-5', 'Asia/Jakarta')).toBe(
      'Runs Monday–Friday at 09:00 Asia/Jakarta',
    );
    expect(describeCron('0 3 1 * *', 'UTC')).toBe('Runs on the 1st of every month at 03:00 UTC');
  });

  it('rejects malformed cron expressions with field-level errors', () => {
    expect(parseCronExpression('0 2 * *').valid).toBe(false);
    expect(parseCronExpression('0 25 * * *').valid).toBe(false);
    expect(parseCronExpression('61 2 * * *').valid).toBe(false);
    expect(parseCronExpression('0 2 32 * *').valid).toBe(false);
    expect(parseCronExpression('0 2 * 13 *').valid).toBe(false);
    expect(parseCronExpression('0 2 * * 8').valid).toBe(false);
  });

  it('computes the next matching run in the specified timezone', () => {
    // 2026-12-14 01:30 UTC == 2026-12-14 08:30 Asia/Jakarta
    const now = new Date('2026-12-14T01:30:00Z');
    const nextUtc = getNextCronRun('0 2 * * *', 'UTC', now);
    expect(nextUtc?.toISOString()).toBe('2026-12-14T02:00:00.000Z');

    // 02:00 Asia/Jakarta on next day (2026-12-15 02:00+07:00 == 2026-12-14T19:00:00Z)
    const nextJkt = getNextCronRun('0 2 * * *', 'Asia/Jakarta', now);
    expect(nextJkt?.toISOString()).toBe('2026-12-14T19:00:00.000Z');

    const label = formatCronNextRun('0 2 * * *', 'Asia/Jakarta', now);
    expect(label).toContain('02:00');
    expect(label).toContain('Asia/Jakarta');
  });
});
