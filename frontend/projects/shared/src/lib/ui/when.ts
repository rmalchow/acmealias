import { currentLocale } from '../i18n/i18n';

/*
 * Times and dates are formatted by Intl in the app's language (ci-ux 5.4.3), never typed as English:
 * `ago` uses Intl.RelativeTimeFormat, `exactTime` and `day` use Intl.DateTimeFormat. The language is the
 * one provideLocale chose; `locale` overrides it for a test.
 */

const relative = new Map<string, Intl.RelativeTimeFormat>();
const relativeNow = new Map<string, Intl.RelativeTimeFormat>();

function relativeFormat(locale: string, auto: boolean): Intl.RelativeTimeFormat {
  const cache = auto ? relativeNow : relative;
  let f = cache.get(locale);
  if (!f) {
    f = new Intl.RelativeTimeFormat(locale, { style: 'narrow', numeric: auto ? 'auto' : 'always' });
    cache.set(locale, f);
  }
  return f;
}

/**
 * "2h ago": how long ago something happened, in the fewest characters that still say it (staff tables put the
 * absolute time in a tooltip). Under a minute is "now" in English. Null, never happened, or not recorded is
 * "—", never a date: an absent sign-in must not read as one (staff-console: "shown as absent rather than as a
 * date").
 */
export function ago(iso: string | null | undefined, now: number = Date.now(), locale: string = currentLocale()): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return relativeFormat(locale, true).format(0, 'second');
  const m = Math.round(s / 60);
  if (m < 60) return relativeFormat(locale, false).format(-m, 'minute');
  const h = Math.round(m / 60);
  if (h < 24) return relativeFormat(locale, false).format(-h, 'hour');
  const d = Math.round(h / 24);
  if (d < 45) return relativeFormat(locale, false).format(-d, 'day');
  const mo = Math.round(d / 30.44);
  if (mo < 12) return relativeFormat(locale, false).format(-mo, 'month');
  return relativeFormat(locale, false).format(-Math.round(d / 365.25), 'year');
}

/** The absolute time behind `ago`, for its tooltip; empty when there is none. */
export function exactTime(iso: string | null | undefined, locale: string = currentLocale()): string {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(t);
}

/** "2 Nov 2026": a calendar day, for creation and joining dates. */
export function day(iso: string | null | undefined, locale: string = currentLocale()): string {
  if (!iso) return '—';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '—' : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(t);
}
