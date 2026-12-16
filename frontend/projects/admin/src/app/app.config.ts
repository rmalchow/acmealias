import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideHttpClient, withInterceptors, withXsrfConfiguration, withXhr } from '@angular/common/http';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { registerLocaleData } from '@angular/common';
import en from '@angular/common/locales/en';
import { routes } from './app.routes';
import { API_ROOT, KIT_MESSAGES, SHARED_MESSAGES, SessionService, authInterceptor, provideLocale } from '@acme/shared';
import { ADMIN_MESSAGES } from './messages.generated';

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
 * service and the XSRF convention, all from `@acme/shared`.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    ...provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(
      withXhr(),
      withXsrfConfiguration({ cookieName: 'XSRF-TOKEN', headerName: 'X-XSRF-TOKEN' }),
      withInterceptors([authInterceptor]),
    ),
    // The staff tree (staff-activity 8.1): /me, sign-in and sign-out, and every list are under
    // /api/admin, which answers only on the staff host and only to a staff-plane session.
    { provide: API_ROOT, useValue: '/api/admin' },
    provideAppInitializer(() => inject(SessionService).load()),
  ],
};
