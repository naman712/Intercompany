import { describe, expect, it, vi } from 'vitest';
vi.mock('../lib/server/db', () => ({ prisma: {} }));
vi.mock('../lib/server/ingest', () => ({ storeFile: async () => 'x' }));
vi.mock('../lib/server/runner', () => ({ latestRun: async () => null }));
import { reminderDate } from '../lib/server/autoReminders';

describe('reminderDate', () => {
  it('is three days before the end of the as-of month', () => {
    expect(reminderDate('2026-11-30', 3)).toEqual({ period: '2026-11', date: '2026-11-27', monthEnd: '2026-11-30' });
    expect(reminderDate('2026-11-12', 3).date).toBe('2026-11-27');
  });
  it('handles February and year ends', () => {
    expect(reminderDate('2028-02-10', 3).date).toBe('2028-02-26');
    expect(reminderDate('2026-12-31', 0)).toEqual({ period: '2026-12', date: '2026-12-31', monthEnd: '2026-12-31' });
  });
});
