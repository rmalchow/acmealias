import { LANGUAGE_KEY, aroundLink, currentLocale, pickLanguage, provideLocale, resolveLocale, t, type MessageSet } from './i18n';

describe('resolveLocale (ci-ux 5.6.1)', () => {
  const offered = ['en', 'de'];

  it('an explicit pick wins over the saved locale and the browser', () => {
    expect(resolveLocale(offered, { pick: 'de', saved: 'en', browser: ['en'] }, 'en')).toBe('de');
  });

  it('then the saved locale, then the request, then the browser list in order', () => {
    expect(resolveLocale(offered, { saved: 'de', browser: ['en'] }, 'en')).toBe('de');
    expect(resolveLocale(offered, { requested: ['de'], browser: ['en'] }, 'en')).toBe('de');
    expect(resolveLocale(offered, { browser: ['fr-FR', 'de-AT'] }, 'en')).toBe('de');
  });

  it('a region is dropped when only the language is offered', () => {
    expect(resolveLocale(['en'], { browser: ['en-GB'] }, 'en')).toBe('en');
  });

  it('falls back to the default, never to a tag that is not offered', () => {
    expect(resolveLocale(offered, { pick: 'xx', browser: ['fr'] }, 'en')).toBe('en');
    expect(resolveLocale(offered, {}, 'de')).toBe('de');
  });
});

describe('t and aroundLink', () => {
  const sets: MessageSet[] = [
    {
      en: {
        'probe.plain': 'Hello',
        'probe.count': { one: '{n} entry', other: '{n} entries' },
        'probe.link': 'Read the {link} now.',
      },
    },
  ];

  it('looks up the text, fills placeholders, and picks the plural form', () => {
    provideLocale(...sets);
    expect(t('probe.plain')).toBe('Hello');
    expect(t('probe.count', { n: 1 })).toBe('1 entry');
    expect(t('probe.count', { n: 3 })).toBe('3 entries');
  });

  it('a missing key shows the key itself', () => {
    provideLocale(...sets);
    expect(t('probe.missing')).toBe('probe.missing');
  });

  it('a link is cut out of the one text', () => {
    provideLocale(...sets);
    expect(aroundLink('probe.link')).toEqual({ before: 'Read the ', after: ' now.' });
  });
});

describe('pickLanguage (5.6.1 step 1)', () => {
  afterEach(() => localStorage.removeItem(LANGUAGE_KEY));

  it('a picked language is the one the next load shows', () => {
    pickLanguage('de');
    provideLocale({ en: { 'probe.plain': 'Hello' } });
    expect(currentLocale()).toBe('de');
  });
});
