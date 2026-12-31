import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** The product's name until the server has named another. The server's default is the same. */
export const DEFAULT_WORDMARK = 'PicoAlias';
/** The built-in accent: the kit's blue. Lower case, #rrggbb. */
export const DEFAULT_ACCENT = '#0b5cad';

/** The instance's brand as `/api/me` carries it, and as the sign-in answer does (picogit's Brand). */
export interface InstanceBrand {
  wordmark: string;
  logo_url: string | null;
  accent: string;
  background_url: string | null;
}

type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf(c: readonly number[]): string {
  return '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** `hex` moved `weight` (0 to 1) of the way towards `other`. */
function mix(hex: string, other: string, weight: number): string {
  const a = rgb(hex);
  const b = rgb(other);
  return hexOf(a.map((v, i) => v * (1 - weight) + b[i] * weight));
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** What accent-coloured text stands on, as the kit's tokens have it: the page, a row under the mouse; in the dark theme a raised surface. */
const LIGHT = ['#f6f7f9', '#eceef2'];
const DARK = ['#1b2028', '#232932'];

/** `hex` moved towards `other` in steps of 2 %, each from `hex` itself, until it can be read on all of `surfaces`. */
function readable(hex: string, other: string, surfaces: readonly string[]): string {
  let shade = hex;
  for (let step = 1; step <= 50 && surfaces.some((s) => contrast(shade, s) < 4.5); step++) shade = mix(hex, other, step / 50);
  return shade;
}

/**
 * The accent's custom properties, for the document root; the kit does not derive them itself. Whatever the accent, text reaches
 * WCAG's 4.5:1 in every place the kit draws it (design of ci-settings, decision 15):
 *
 * - `--accent`, the fill of primary buttons in the light theme, is the accent unchanged, and `--accent-on` the text on it;
 * - `--accent-hover`, the fill under the mouse, is darker, or lighter where the text could no longer be read;
 * - `--accent-text` and `--accent-text-dark` are links in the two themes: on the page, on a row under the mouse, and on the pale
 *   accent of a current entry, which the kit mixes from the accent (10 % in white, 22 % in its dark surface).
 */
export function accentVars(accent: string): Record<string, string> {
  const hex = accent.toLowerCase();
  const on = contrast(hex, '#ffffff') >= 4.5 ? '#ffffff' : '#000000';
  const darker = mix(hex, '#000000', 0.15);
  return {
    '--accent': hex,
    '--accent-hover': contrast(darker, on) >= 4.5 ? darker : mix(hex, '#ffffff', 0.15),
    '--accent-text': readable(hex, '#000000', [...LIGHT, mix('#ffffff', hex, 0.1)]),
    '--accent-text-dark': readable(hex, '#ffffff', [...DARK, mix('#161a20', hex, 0.22)]),
    '--accent-on': on,
  };
}

/**
 * The instance's wordmark, logo and accent, read by the top bars, the sign-in screen and the staff theme page. The built-in
 * ones until the server has answered. The accent is written to the document root as custom properties, so the kit's colours
 * and the shell follow it.
 */
@Injectable({ providedIn: 'root' })
export class InstanceTheme {
  private readonly http = inject(HttpClient);
  private readonly doc = inject(DOCUMENT);
  private readonly stored = signal<InstanceBrand | null>(null);
  readonly wordmark = computed(() => this.stored()?.wordmark || DEFAULT_WORDMARK);
  readonly logoUrl = computed(() => this.stored()?.logo_url ?? null);
  readonly accent = computed(() => this.stored()?.accent ?? DEFAULT_ACCENT);

  constructor() {
    effect(() => {
      const accent = this.stored()?.accent ?? '';
      const root = this.doc.documentElement;
      for (const [name, value] of Object.entries(accentVars(/^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_ACCENT))) {
        root.style.setProperty(name, value);
      }
    });
  }

  /**
   * Reads the brand from `GET /api/me`. A signed-out person gets a 401 that carries the brand too, which is what the sign-in
   * screen shows. Any other failure is thrown.
   */
  async reload(): Promise<void> {
    try {
      const me = await firstValueFrom(this.http.get<{ brand: InstanceBrand }>('/api/me'));
      this.set(me.brand);
    } catch (err) {
      const body: unknown = err instanceof HttpErrorResponse ? err.error : null;
      const brand = (body as { brand?: InstanceBrand } | null)?.brand;
      if (err instanceof HttpErrorResponse && err.status === 401 && brand) this.set(brand);
      else throw err;
    }
  }

  /** Takes a brand the server has just answered with (a saved change carries it). */
  set(brand: InstanceBrand | undefined): void {
    if (brand) this.stored.set(brand);
  }
}
