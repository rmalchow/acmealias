import { EnvironmentProviders, LOCALE_ID, Pipe, PipeTransform, Provider, provideAppInitializer } from '@angular/core';
import { LANGUAGES } from './languages.generated';

/** The language the apps start in when nothing else says: English, the catalogue every other one is checked against. */
export const DEFAULT_LANGUAGE = 'en';
/** The languages the apps offer, English first, each named in itself. */
export const OFFERED_LANGUAGES = LANGUAGES;

/**
 * The runtime of the texts (picorules ci-ux 5.5 to 5.7).
 *
 * A message set is what a generated module exports: one table per language tag, each mapping a key to a
 * text, or to an object of CLDR plural forms ({ one: ..., other: ... }). The code never reads the catalogue
 * JSON; it reads these tables. Usage, with the key a dotted name such as admin.accounts.title:
 *
 *   provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES)   // in app.config.ts providers
 *   t(key)                                                         // in TypeScript
 *   {{ key | t }}                                                  // in a template, key a string literal
 *   t(key, { n: 3 })                                               // "{n}" filled; counted forms picked by n
 *
 * A message with a link is built from parts: the English text holds one `{link}`, and `aroundLink` returns
 * the text before and after it. The code wraps the link itself (5.7.1).
 */

export type MessageEntry = string | { readonly [category: string]: string };
export type MessageTable = { readonly [key: string]: MessageEntry };
/**
 * One app's texts (picoidp's pattern): the English table, always present, and a loader per other language,
 * each loaded when its language is shown. A set with no loaders (the kit's and the shared words) is all eager.
 */
export type MessageSet = {
  readonly en: MessageTable;
  readonly loaders?: { readonly [tag: string]: () => Promise<{ readonly messages: MessageTable }> };
};
export type MessageParams = Readonly<Record<string, string | number>>;

/** The storage key of the person's pick (5.6.1 step 1): written by pickLanguage, read when the page loads. */
export const LANGUAGE_KEY = 'acme.lang';

let current = DEFAULT_LANGUAGE;
/** Each provided set, with the tables of the languages loaded so far. */
const sets: { set: MessageSet; loaded: { [tag: string]: MessageTable } }[] = [];
const formatters = new Map<string, Intl.PluralRules>();
const numbers = new Map<string, Intl.NumberFormat>();

/** The language the texts and the formatted dates are in. `en` until provideLocale has run. */
export function currentLocale(): string {
  return current;
}

/**
 * Picks the language a page shows (5.6.1): an explicit pick, else the person's saved locale (signed-in apps),
 * else the request's `ui_locales` (sign-in only), else the browser's list in order, else the default. A tag
 * matches an offered tag exactly, then by its language alone (`de-AT` becomes `de` when only `de` is offered).
 * Returns the default when nothing matches; never a tag that is not offered.
 */
export function resolveLocale(
  offered: readonly string[],
  choices: { pick?: string | null; saved?: string | null; requested?: readonly string[] | null; browser?: readonly string[] | null },
  fallback: string,
): string {
  const candidates = [choices.pick, choices.saved, ...(choices.requested ?? []), ...(choices.browser ?? [])];
  for (const tag of candidates) {
    if (!tag) continue;
    if (offered.includes(tag)) return tag;
    const base = tag.split('-')[0];
    if (offered.includes(base)) return base;
  }
  return fallback;
}

/**
 * Keeps the language the person picked (5.6.1 step 1). The page reads it when it loads, so the change shows once the page
 * has loaded again: the caller reloads it.
 */
export function pickLanguage(tag: string): void {
  try {
    localStorage.setItem(LANGUAGE_KEY, tag);
  } catch {
    // storage blocked: the pick is not kept, and the page keeps its language
  }
}

function readPick(): string | null {
  try {
    return localStorage.getItem(LANGUAGE_KEY);
  } catch {
    return null; // storage blocked: no pick, as with the theme
  }
}

/**
 * Sets the language and the message tables, and `<html lang>` (5.6.2). Call it once, before the first screen,
 * with the message sets of the app. Returns the providers: LOCALE_ID, so that the date, number and plural
 * formatting of Angular follows the same language, and an initializer that loads the chosen language's texts
 * before the first screen is drawn.
 */
export function provideLocale(...messageSets: MessageSet[]): Array<Provider | EnvironmentProviders> {
  const browser = typeof navigator !== 'undefined' ? navigator.languages : [];
  current = resolveLocale(
    OFFERED_LANGUAGES.map((l) => l.tag),
    { pick: readPick(), browser },
    DEFAULT_LANGUAGE,
  );
  sets.splice(0, sets.length, ...messageSets.map((set) => ({ set, loaded: {} })));
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  return [{ provide: LOCALE_ID, useValue: current }, provideAppInitializer(() => loadCurrent())];
}

/** Loads the chosen language's texts from each set that has them (English needs no load). */
async function loadCurrent(): Promise<void> {
  if (current === DEFAULT_LANGUAGE) return;
  await Promise.all(
    sets.map(async (entry) => {
      const load = entry.set.loaders?.[current];
      if (load && !entry.loaded[current]) entry.loaded[current] = (await load()).messages;
    }),
  );
}

/**
 * The text of a key in the current language, else in English, else the key itself (5.5.1). Placeholders are
 * filled from `params`; a number is formatted with Intl in the current language. A counted entry takes the
 * plural form of `params.n`; a placeholder without a value is left as typed, which the generator's checks
 * make a visible mistake rather than a silent one.
 */
export function t(key: string, params: MessageParams = {}): string {
  const entry = lookup(key);
  if (entry === undefined) return key;
  let text: string;
  if (typeof entry === 'string') {
    text = entry;
  } else {
    const n = typeof params['n'] === 'number' ? params['n'] : 0;
    let rules = formatters.get(current);
    if (!rules) {
      rules = new Intl.PluralRules(current);
      formatters.set(current, rules);
    }
    text = entry[rules.select(n)] ?? entry['other'] ?? '';
  }
  return text.replace(/\{([A-Za-z_]+)\}/g, (whole, name: string) => {
    const v = params[name];
    if (v === undefined) return whole;
    return typeof v === 'number' ? formatNumber(v) : v;
  });
}

/** The text before and after the `{link}` of a message, for a template that wraps the link itself. */
export function aroundLink(key: string, params: MessageParams = {}): { before: string; after: string } {
  const text = t(key, params);
  const at = text.indexOf('{link}');
  if (at < 0) return { before: text, after: '' };
  return { before: text.slice(0, at), after: text.slice(at + '{link}'.length) };
}

function formatNumber(n: number): string {
  let f = numbers.get(current);
  if (!f) {
    f = new Intl.NumberFormat(current);
    numbers.set(current, f);
  }
  return f.format(n);
}

function lookup(key: string): MessageEntry | undefined {
  for (const tag of [current, DEFAULT_LANGUAGE]) {
    for (const entry of sets) {
      const table = tag === DEFAULT_LANGUAGE ? entry.set.en : entry.loaded[tag];
      const hit = table?.[key];
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/** `{{ admin.accounts.title | t }}`. Pure: the text depends only on the key and the parameters. */
@Pipe({ name: 't' })
export class TranslatePipe implements PipeTransform {
  transform(key: string, params?: MessageParams): string {
    return t(key, params ?? {});
  }
}
