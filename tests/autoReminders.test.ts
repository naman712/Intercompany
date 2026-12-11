import { describe, expect, it, vi } from 'vitest';
vi.mock('../lib/server/db', () => ({ prisma: {} }));
vi.mock('../lib/server/ingest', () => ({ storeFile: async () => 'x' }));
vi.mock('../lib/server/runner', () => ({ latestRun: async () => null }));
import { reminderDate } from '../lib/server/autoReminders';

describe('reminderDate', () => {
  it('is the set number of days before the cut-off date', () => {
    expect(reminderDate('2026-11-16', 3)).toEqual({ period: '2026-11-16', date: '2026-11-13', cutoff: '2026-11-16' });
    expect(reminderDate('2026-11-30', 3).date).toBe('2026-11-27');
  });
  it('crosses month and year boundaries', () => {
    expect(reminderDate('2027-01-02', 3).date).toBe('2026-12-30');
    expect(reminderDate('2028-03-01', 1).date).toBe('2028-02-29');
    expect(reminderDate('2026-12-31', 0).date).toBe('2026-12-31');
  });
});
