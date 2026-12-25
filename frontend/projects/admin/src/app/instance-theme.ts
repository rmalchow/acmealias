import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '@acme/shared';
import type { ThemeBrand } from '@pico/pico-uikit';

/** The instance theme as the server answers it: the values in effect, the factory default, and which of them the instance sets itself. */
export interface InstanceThemeState {
  wordmark: string;
  accent: string;
  logo: { url: string; content_type: string } | null;
  factory: { wordmark: string; accent: string };
  own: { wordmark: boolean; accent: boolean; logo: boolean };
}

/** Shown before the first answer, so the top bar is never blank. It matches the server's factory default. */
const FACTORY = { wordmark: 'AcmeAlias', accent: '#55ffdd' };

/**
 * The instance's theme, one for everyone on it: the top bar takes its logo, wordmark and accent from here, and the
 * theme page reads and changes it.
 */
@Injectable({ providedIn: 'root' })
export class InstanceTheme {
  private readonly api = inject(ApiService);
  readonly state = signal<InstanceThemeState | null>(null);
  /** The top bar's brand: the instance's logo and wordmark, on the accent bar. */
  readonly brand = computed<ThemeBrand>(() => {
    const s = this.state();
    return { wordmark: s?.wordmark ?? FACTORY.wordmark, logo_url: s?.logo?.url ?? null, topbar: 'accent' };
  });
  readonly accent = computed(() => this.state()?.accent ?? FACTORY.accent);

  /** Reads the theme from the server and makes it the one on screen. */
  async reload(): Promise<void> {
    this.state.set(await firstValueFrom(this.api.rootGet<InstanceThemeState>('/theme')));
  }
}
