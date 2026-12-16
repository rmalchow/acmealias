import { TestBed } from '@angular/core/testing';
import { THEME_KEY, Theme } from './theme';

/**
 * The real script file (public/theme.js), read as text, so the spec tests what the page loads. `ng test`
 * runs from the workspace root (frontend/), which is where `public/` is.
 */
const proc = (globalThis as unknown as {
  process: { cwd(): string; getBuiltinModule(id: 'node:fs'): { readFileSync(path: string, enc: 'utf8'): string } };
}).process;
const themeScript = proc.getBuiltinModule('node:fs').readFileSync(`${proc.cwd()}/public/theme.js`, 'utf8');

/** Runs the pre-paint script as the browser does at the top of <head>. */
function runPrePaint() {
  new Function(themeScript)();
}

/** A matchMedia stub whose answer the test can change, firing the listeners like a browser would. */
function stubMedia(dark: boolean) {
  const listeners: ((e: { matches: boolean }) => void)[] = [];
  const mq = { matches: dark, addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.push(fn) };
  vi.stubGlobal('matchMedia', () => mq);
  return (next: boolean) => {
    mq.matches = next;
    listeners.forEach((fn) => fn({ matches: next }));
  };
}

describe('Theme', () => {
  beforeEach(() => {
    localStorage.removeItem(THEME_KEY);
    document.documentElement.removeAttribute('data-theme');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('follows the system, live, while nothing is chosen, and leaves data-theme unset', () => {
    const flip = stubMedia(false);
    const t = TestBed.inject(Theme);
    expect(t.mode()).toBe('light');
    flip(true);
    expect(t.mode()).toBe('dark');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('keeps a choice, which a new instance reads back and the system no longer overrides', () => {
    const flip = stubMedia(false);
    TestBed.inject(Theme).toggle();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');

    TestBed.resetTestingModule();
    document.documentElement.removeAttribute('data-theme');
    const again = TestBed.inject(Theme);
    expect(again.choice()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    flip(false);
    expect(again.mode()).toBe('dark');
  });

  it("forgets the pick on 'system': storage cleared, data-theme unset, the system followed again", () => {
    const flip = stubMedia(false);
    const t = TestBed.inject(Theme);
    t.set('dark');
    expect(t.picked()).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    t.set('system');
    expect(t.picked()).toBe('system');
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(t.mode()).toBe('light');
    flip(true);
    expect(t.mode()).toBe('dark');
  });

  it('stores the key as acme.theme, the value the pre-paint script reads', () => {
    expect(THEME_KEY).toBe('acme.theme');
  });

  describe('pre-paint script and the ?theme= hand-off', () => {
    beforeEach(() => {
      history.replaceState(null, '', '/');
    });

    it('applies a stored pick to data-theme before Angular runs', () => {
      localStorage.setItem(THEME_KEY, 'dark');
      runPrePaint();
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });

    it('leaves data-theme unset when nothing is stored', () => {
      runPrePaint();
      expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    });

    it('takes ?theme= once: stores it, applies it, and removes it from the URL, keeping the rest', () => {
      history.replaceState(null, '', '/console/?x=1&theme=dark&y=2#top');
      runPrePaint();
      expect(localStorage.getItem(THEME_KEY)).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(location.search).toBe('?x=1&y=2');
      expect(location.hash).toBe('#top');
    });

    it('lets the ?theme= pick win over an earlier stored pick, and the Theme service reads it back', () => {
      localStorage.setItem(THEME_KEY, 'light');
      history.replaceState(null, '', '/?theme=dark');
      runPrePaint();
      expect(TestBed.inject(Theme).choice()).toBe('dark');
    });

    it('removes an unknown ?theme= value without storing it', () => {
      history.replaceState(null, '', '/?theme=blue');
      runPrePaint();
      expect(location.search).toBe('');
      expect(localStorage.getItem(THEME_KEY)).toBeNull();
      expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    });
  });
});
