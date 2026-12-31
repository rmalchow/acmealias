import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** The instance theme as the server answers it: the values in effect, the factory default, and which of them the instance sets itself. */
export interface InstanceThemeState {
  wordmark: string;
  accent: string;
  logo: { url: string; content_type: string } | null;
  factory: { wordmark: string; accent: string };
  own: { wordmark: boolean; accent: boolean; logo: boolean };
}

/** Shown before the first answer, and when the read fails. It matches the server's factory default. */
const FACTORY = { wordmark: 'PicoAlias', accent: '#0b5cad' };

/** The branding is public: both consoles read it signed in or not, so it has one address that does not depend on the app. */
const THEME_URL = '/api/v1/theme';

/**
 * The instance's theme, one for everyone on it. The accent is the accent of the whole app: it is set on the root element,
 * and the kit's and our tokens derive every shade from it. The staff theme page reads the same state and changes it.
 */
@Injectable({ providedIn: 'root' })
export class InstanceTheme {
  private readonly http = inject(HttpClient);
  private readonly doc = inject(DOCUMENT);
  readonly state = signal<InstanceThemeState | null>(null);
  readonly wordmark = computed(() => this.state()?.wordmark ?? FACTORY.wordmark);
  readonly logoUrl = computed(() => this.state()?.logo?.url ?? null);
  readonly accent = computed(() => this.state()?.accent ?? FACTORY.accent);

  constructor() {
    effect(() => applyAccent(this.doc.documentElement, this.accent()));
  }

  /** Reads the theme from the server and makes it the one on screen. */
  async reload(): Promise<void> {
    this.state.set(await firstValueFrom(this.http.get<InstanceThemeState>(THEME_URL)));
  }
}

/**
 * Makes `accent` the app's accent on `root`. `--accent-on` is the text on an accent fill: white or near-black, whichever
 * reads better on it, by WCAG contrast. The other accent shades follow from `--accent` in the tokens.
 */
export function applyAccent(root: HTMLElement, accent: string): void {
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-on', accentOn(accent));
}

const INK = '#0b1220';

/** The text colour that reads on an accent fill: white or near-black, by WCAG contrast. */
export function accentOn(hex: string): string {
  const l = luminance(hex);
  const onWhite = 1.05 / (l + 0.05);
  const onInk = (l + 0.05) / (luminance(INK) + 0.05);
  return onWhite >= onInk ? '#ffffff' : INK;
}

/** Relative luminance of a `#rrggbb` colour (WCAG 2). */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
