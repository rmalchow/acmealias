import { type KitSearchProvider, type KitSearchResult } from '@pico/pico-uikit';
import { ApiService, t, until, type StaffAccount, type StaffDomain, type StaffUser } from '@picoalias/shared';

/** The staff list endpoints take `q` (the filter) and `limit`. A failed request rejects, so its group says so. */
const SEARCH_LIMIT = '8';

/**
 * The kinds the top-bar search finds, in the order of their groups (pico-uikit USAGE.md, section 21), and the page
 * each result opens. The kit reports a chosen result with its provider's label, so the app matches the label here,
 * the same texts the providers were built with.
 */
export function searchKinds(): { label: string; route: string }[] {
  return [
    { label: t('admin.nav.domains'), route: '/domains' },
    { label: t('admin.nav.accounts'), route: '/accounts' },
    { label: t('admin.nav.people'), route: '/people' },
  ];
}

/** Domains: a challenge name and every domain name on it, opened at its detail. */
export const domainSearch = (api: ApiService): KitSearchProvider => ({
  label: t('admin.nav.domains'),
  search: (q, signal) =>
    until(api.rootList<StaffDomain>('/domains', { q, limit: SEARCH_LIMIT }), signal).then((p) =>
      p.items.map((d): KitSearchResult => ({ id: d.id, title: d.names.join(', '), detail: d.account.name })),
    ),
});

/** Accounts, by name, opened at the account's page. */
export const accountSearch = (api: ApiService): KitSearchProvider => ({
  label: t('admin.nav.accounts'),
  search: (q, signal) =>
    until(api.rootList<StaffAccount>('/accounts', { q, limit: SEARCH_LIMIT }), signal).then((p) =>
      p.items.map((a): KitSearchResult => ({ id: a.id, title: a.name, detail: a.slug })),
    ),
});

/** People, by name or address, opened at the person's page. */
export const peopleSearch = (api: ApiService): KitSearchProvider => ({
  label: t('admin.nav.people'),
  search: (q, signal) =>
    until(api.rootList<StaffUser>('/users', { q, limit: SEARCH_LIMIT }), signal).then((p) =>
      p.items.map((u): KitSearchResult => ({ id: u.id, title: u.displayName, detail: u.email ?? undefined })),
    ),
});
