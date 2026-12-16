import { ago, day, exactTime } from './when';

describe('ago (Intl.RelativeTimeFormat)', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const at = (ms: number) => new Date(now - ms).toISOString();

  it('English: under a minute, minutes, hours, days, months, years', () => {
    expect(ago(at(30_000), now, 'en')).toBe('now');
    expect(ago(at(5 * 60_000), now, 'en')).toBe('5m ago');
    expect(ago(at(2 * 3_600_000), now, 'en')).toBe('2h ago');
    expect(ago(at(3 * 86_400_000), now, 'en')).toBe('3d ago');
    expect(ago(at(120 * 86_400_000), now, 'en')).toBe('4mo ago');
    expect(ago(at(800 * 86_400_000), now, 'en')).toBe('2y ago');
  });

  it('a null or unparseable time is "—", never a date', () => {
    expect(ago(null, now, 'en')).toBe('—');
    expect(ago(undefined, now, 'en')).toBe('—');
    expect(ago('not a date', now, 'en')).toBe('—');
  });

  it('a future time reads as now, not as a negative age', () => {
    expect(ago(new Date(now + 60_000).toISOString(), now, 'en')).toBe('now');
  });

  it('takes its language from the argument, so the same key reads in another language', () => {
    expect(ago(at(2 * 3_600_000), now, 'de')).toBe('vor 2 Std.');
  });
});

describe('exactTime and day (Intl.DateTimeFormat)', () => {
  it('English: medium date with a short time, and a calendar day', () => {
    const iso = '2026-11-02T10:05:00Z';
    expect(exactTime(iso, 'en')).toBe(new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)));
    expect(exactTime(iso, 'en')).toMatch(/Nov 2, 2026/);
    expect(day(iso, 'en')).toBe('Nov 2, 2026');
  });

  it('an absent or invalid date is empty for the tooltip and "—" for the day', () => {
    expect(exactTime(null, 'en')).toBe('');
    expect(exactTime('nope', 'en')).toBe('');
    expect(day(null, 'en')).toBe('—');
    expect(day('nope', 'en')).toBe('—');
  });
});
