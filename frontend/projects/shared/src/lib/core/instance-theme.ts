import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';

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
 * The instance's theme, one for everyone on it: both consoles read it for their top bar, and the staff theme page reads
 * and changes it. Each app decides how its bar wears it (the staff bar takes the accent, the customer bar follows the
 * light or dark scheme).
 */
@Injectable({ providedIn: 'root' })
export class InstanceTheme {
  private readonly api = inject(ApiService);
  readonly state = signal<InstanceThemeState | null>(null);
  readonly wordmark = computed(() => this.state()?.wordmark ?? FACTORY.wordmark);
  readonly logoUrl = computed(() => this.state()?.logo?.url ?? null);
  readonly accent = computed(() => this.state()?.accent ?? FACTORY.accent);

  /** Reads the theme from the server and makes it the one on screen. */
  async reload(): Promise<void> {
    this.state.set(await firstValueFrom(this.api.rootGet<InstanceThemeState>('/theme')));
  }
}
