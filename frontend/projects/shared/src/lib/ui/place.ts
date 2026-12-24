/** Which side of its anchor a popover prefers. */
export type Side = 'bottom' | 'top' | 'right' | 'left';

/** Gap between anchor and popover, and the margin kept from the viewport's edges, in px. */
const GAP = 6;
const MARGIN = 8;

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** A horizontal band a popover is kept inside, in viewport px (the content column, say). */
export interface Band {
  left: number;
  right: number;
}

/**
 * Where a popover of size `pop` goes next to `anchor` inside a `vw`×`vh` viewport: on `side` if it fits,
 * else on the opposite side, then clamped to stay on screen — and, given a `band`, inside that band
 * too where it is wide enough. Pure, so it is tested without a DOM (design D4: the Popover API puts
 * the element in the top layer; placing it is ours).
 */
export function position(
  anchor: Rect,
  pop: { width: number; height: number },
  side: Side,
  vw: number,
  vh: number,
  band?: Band,
): { top: number; left: number; side: Side } {
  const fits: Record<Side, boolean> = {
    bottom: anchor.top + anchor.height + GAP + pop.height <= vh - MARGIN,
    top: anchor.top - GAP - pop.height >= MARGIN,
    right: anchor.left + anchor.width + GAP + pop.width <= vw - MARGIN,
    left: anchor.left - GAP - pop.width >= MARGIN,
  };
  const opposite: Record<Side, Side> = { bottom: 'top', top: 'bottom', right: 'left', left: 'right' };
  const chosen = fits[side] || !fits[opposite[side]] ? side : opposite[side];

  let top: number;
  let left: number;
  if (chosen === 'bottom' || chosen === 'top') {
    top = chosen === 'bottom' ? anchor.top + anchor.height + GAP : anchor.top - GAP - pop.height;
    left = anchor.left + anchor.width / 2 - pop.width / 2;
  } else {
    left = chosen === 'right' ? anchor.left + anchor.width + GAP : anchor.left - GAP - pop.width;
    top = anchor.top + anchor.height / 2 - pop.height / 2;
  }
  // The band, cut to the viewport; ignored where it cannot hold the popover at all.
  const lo = Math.max(MARGIN, band ? band.left + MARGIN : MARGIN);
  const hi = Math.min(vw - MARGIN, band ? band.right - MARGIN : vw - MARGIN);
  const [minL, maxR] = hi - lo >= pop.width ? [lo, hi] : [MARGIN, vw - MARGIN];
  left = Math.min(Math.max(left, minL), Math.max(minL, maxR - pop.width));
  top = Math.min(Math.max(top, MARGIN), Math.max(MARGIN, vh - MARGIN - pop.height));
  return { top, left, side: chosen };
}

/** How place() may be asked to place. */
export interface PlaceOptions {
  /** An element whose left and right edges the popover stays between (the page's content column). */
  within?: Element | null;
}

/**
 * Places `pop` (a fixed-position popover in the top layer) next to `anchor`, and keeps it there while
 * the page scrolls or resizes. Returns the function that stops following.
 */
export function place(anchor: HTMLElement, pop: HTMLElement, side: Side = 'bottom', opts: PlaceOptions = {}): () => void {
  const update = () => {
    const a = anchor.getBoundingClientRect();
    const p = pop.getBoundingClientRect();
    const w = opts.within?.getBoundingClientRect();
    const at = position(a, p, side, window.innerWidth, window.innerHeight, w ? { left: w.left, right: w.right } : undefined);
    pop.style.position = 'fixed';
    pop.style.margin = '0';
    pop.style.top = `${at.top}px`;
    pop.style.left = `${at.left}px`;
    pop.dataset['side'] = at.side;
  };
  update();
  window.addEventListener('scroll', update, true);
  window.addEventListener('resize', update);
  return () => {
    window.removeEventListener('scroll', update, true);
    window.removeEventListener('resize', update);
  };
}

/** Whether this browser has the Popover API (jsdom in the tests does not). */
export function hasPopover(el: HTMLElement): boolean {
  return typeof (el as HTMLElement & { showPopover?: unknown }).showPopover === 'function';
}
