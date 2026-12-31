import { ApplicationConfig, inject, provideAppInitializer } from '@angular/core';
import { provideHttpClient, withInterceptors, withXsrfConfiguration, withXhr } from '@angular/common/http';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { registerLocaleData } from '@angular/common';
import en from '@angular/common/locales/en';
import { routes } from './app.routes';
import { API_ROOT, ApiService, PicoAliasMark, KIT_MESSAGES, SHARED_MESSAGES, SessionService, authInterceptor, provideLocale, t } from '@picoalias/shared';
import { BUILTIN_BRAND, KIT_PAGER_TEXTS, KIT_SEARCH_PROVIDERS, THEME_KEY } from '@pico/pico-uikit';
import { accountSearch, domainSearch, peopleSearch } from './search-providers';
import { ADMIN_MESSAGES } from './messages';

// The language: provideLocale picks it (ci-ux 5.6) and sets LOCALE_ID and <html lang>. The English
// locale data is the only one registered; a second offered language registers its own here.
registerLocaleData(en);

/**
 * The staff application's providers.
 *
 * Deliberately a copy of the console's rather than a shared factory. The two
 * applications are separate so that their dependencies can diverge — a staff-only
 * screen pulling in a charting library should not enlarge what a customer
 * downloads — and a shared `appConfig` would quietly re-couple exactly that. What
 * IS shared is the part that must not diverge: the interceptor, the session
 * service and the XSRF convention, all from `@picoalias/shared`.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    ...provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(
      withXhr(),
      withXsrfConfiguration({ cookieName: 'XSRF-TOKEN', headerName: 'X-XSRF-TOKEN' }),
      withInterceptors([authInterceptor]),
    ),
    // The staff tree (staff-activity 8.1): /me, sign-in and sign-out, and every list are under
    // /api/admin, which answers only on the staff host and only to a staff-plane session.
    { provide: API_ROOT, useValue: '/api/admin' },
    // The top bar's search: one provider per kind of thing the staff console finds (USAGE.md section 21), each one a
    // lookup in the staff list that it names: domains, accounts, people.
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: domainSearch, deps: [ApiService] },
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: accountSearch, deps: [ApiService] },
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: peopleSearch, deps: [ApiService] },
    // The app's own mark in the top bar, and the theme's storage key, which is the one the copied theme used.
    { provide: BUILTIN_BRAND, useValue: { mark: PicoAliasMark } },
    { provide: KIT_PAGER_TEXTS, useValue: () => ({ label: t('pager.pages'), size: t('pager.rows_per_page'), prev: t('pager.previous'), next: t('pager.next') }) },
    { provide: THEME_KEY, useValue: 'acme.theme' },
    provideAppInitializer(() => inject(SessionService).load()),
  ],
};
