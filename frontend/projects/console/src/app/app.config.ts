import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideHttpClient, withInterceptors, withXsrfConfiguration, withXhr } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { BUILTIN_BRAND, KIT_SEARCH_PROVIDERS, THEME_KEY, type KitSearchProvider } from '@pico/pico-uikit';
import { AcmeMark } from '@acme/shared';
import { registerLocaleData } from '@angular/common';
import en from '@angular/common/locales/en';
import { routes } from './app.routes';
import { KIT_MESSAGES, SHARED_MESSAGES, SessionService, authInterceptor, provideLocale, t } from '@acme/shared';
import { AccountsService } from './features/accounts/accounts.service';
import { CONSOLE_MESSAGES } from './messages.generated';

// The language: provideLocale picks it (ci-ux 5.6) and sets LOCALE_ID and <html lang>. The English
// locale data is the only one registered; a second offered language registers its own here.
registerLocaleData(en);

/**
 * The top bar's search (pico-uikit USAGE.md, section 21): one provider per kind of thing the console finds, in this
 * order. The console has no search endpoint yet, so each provider returns no results and invents none; it is
 * replaced by a real lookup when the endpoint exists.
 */
const searchProvider = (labelKey: string) => (): KitSearchProvider => ({
  label: t(labelKey),
  search: () => Promise.resolve([]),
});

export const appConfig: ApplicationConfig = {
  providers: [
    // The top bar's search: one provider per kind, in this order.
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: searchProvider('console.search.projects') },
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: searchProvider('console.search.domains') },
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: searchProvider('console.search.challenges') },
    { provide: KIT_SEARCH_PROVIDERS, multi: true, useFactory: searchProvider('console.search.accounts') },
    // The app's own mark in the top bar (the kit's placeholder otherwise), and the theme's storage key, which is
    // the one the copied theme used, so a choice already made stays made.
    { provide: BUILTIN_BRAND, useValue: { mark: AcmeMark } },
    { provide: THEME_KEY, useValue: 'acme.theme' },
    ...provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding(), withRouterConfig({ paramsInheritanceStrategy: 'always' })),
    provideHttpClient(
      withXhr(),
      // The backend issues an `XSRF-TOKEN` cookie (not HttpOnly, so this can read it) and
      // requires `X-XSRF-TOKEN` on state-changing requests — Angular's native convention, so
      // this is configuration rather than code (D10).
      withXsrfConfiguration({ cookieName: 'XSRF-TOKEN', headerName: 'X-XSRF-TOKEN' }),
      withInterceptors([authInterceptor]),
    ),
    // Two requests before the first screen renders, in this order and both blocking.
    //
    // `/api/v1/me` says who is signed in and which account is selected, and the guards would
    // otherwise have to reason about "not known yet". `/api/v1/accounts` says what that account
    // IS — its kind, whether it is suspended — and the navigation is computed from exactly that
    // (design C11). Loading the list from a screen's ngOnInit, as the
    // switcher used to, would render the bar in one shape and then change it under the pointer.
    //
    // Neither is allowed to stop the application from starting. A signed-out caller gets a 401
    // here, which the auth interceptor turns into sign-in; a failure to reach the service is a
    // screen that says so, not a blank page.
    provideAppInitializer(() => {
      const session = inject(SessionService);
      const accounts = inject(AccountsService);
      return session.load().then(
        () => accounts.load().catch(() => undefined),
        () => undefined,
      );
    }),
  ],
};
