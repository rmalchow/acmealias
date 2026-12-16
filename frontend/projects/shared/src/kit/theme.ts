import { Injectable, computed, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark';
/** What the user picks: a mode, or 'system' (follow prefers-color-scheme; nothing stored). */
export type ThemeChoice = ThemeMode | 'system';

/** Where the choice is kept, per host: the customer and staff consoles each keep their own. */
export const THEME_KEY = 'acme.theme';

/**
 * Light or dark (admin-console: "The console offers a light and a dark theme"). Until the user picks one
 * (nothing stored) the console follows the system's preference, live; a pick is stored and wins from
 * then on. Storage access is best effort: without it the pick lasts until reload. Both themes render
 * from the tokens (`light-dark()`, ci-ux 2.4). The `?theme=` hand-off and the pre-paint script are in
 * `public/theme.js`, which runs before Angular and writes the same key this service reads.
 */
@Injectable({ providedIn: 'root' })
export class Theme {
  /** The stored pick; null: follow the system. */
  readonly choice = signal<ThemeMode | null>(read());
  private readonly system = signal<ThemeMode>('light');
  /** The mode shown now. */
  readonly mode = computed<ThemeMode>(() => this.choice() ?? this.system());

  constructor() {
    if (typeof matchMedia === 'function') {
      const mq = matchMedia('(prefers-color-scheme: dark)');
      this.system.set(mq.matches ? 'dark' : 'light');
      mq.addEventListener?.('change', (e) => this.system.set(e.matches ? 'dark' : 'light'));
    }
    apply(this.choice());
  }

  /** The pick as the three-way control shows it. */
  readonly picked = computed<ThemeChoice>(() => this.choice() ?? 'system');

  /** Keeps a mode, or with 'system' forgets the pick and follows the system again. */
  set(pick: ThemeChoice): void {
    const choice = pick === 'system' ? null : pick;
    this.choice.set(choice);
    apply(choice);
    try {
      if (choice) localStorage.setItem(THEME_KEY, choice);
      else localStorage.removeItem(THEME_KEY);
    } catch {
      // storage unavailable: the pick lasts until reload
    }
  }

  /** Switches to the other mode and keeps it. */
  toggle(): void {
    this.set(this.mode() === 'dark' ? 'light' : 'dark');
  }
}

function read(): ThemeMode | null {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

/** Without a pick data-theme stays unset, so the tokens follow prefers-color-scheme. */
function apply(choice: ThemeMode | null): void {
  const el = document.documentElement;
  if (choice) el.setAttribute('data-theme', choice);
  else el.removeAttribute('data-theme');
}
