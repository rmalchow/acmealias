import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideHttpClient, withInterceptors, withXsrfConfiguration, withXhr } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { registerLocaleData } from '@angular/common';
import en from '@angular/common/locales/en';
import { routes } from './app.routes';
import { KIT_MESSAGES, SHARED_MESSAGES, SessionService, authInterceptor, provideLocale } from '@acme/shared';
import { AccountsService } from './features/accounts/accounts.service';
import { CONSOLE_MESSAGES } from './messages.generated';

// The language: provideLocale picks it (ci-ux 5.6) and sets LOCALE_ID and <html lang>. The English
// locale data is the only one registered; a second offered language registers its own here.
registerLocaleData(en);

export const appConfig: ApplicationConfig = {
  providers: [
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
