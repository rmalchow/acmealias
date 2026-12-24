/** The five status tones the kit draws pills and dots in (design D8). '' is neutral: no class. */
export type Tone = 'ok' | 'info' | 'warn' | 'bad' | '';

/**
 * An old ng-zorro tag colour → the kit tone that replaces it, one to one (design D8): green → ok,
 * blue → info, gold/orange → warn, red → bad, anything else → neutral. For code that still names its
 * states by colour (domain-status.ts's chips), so the template can write
 * `<span class="kit-pill" [class]="'kit-pill ' + toneOf(chip.colour)">`.
 */
export function toneOf(colour: string | null | undefined): Tone {
  switch (colour) {
    case 'green':
    case 'success':
      return 'ok';
    case 'blue':
    case 'processing':
      return 'info';
    case 'gold':
    case 'orange':
    case 'warning':
      return 'warn';
    case 'red':
    case 'error':
      return 'bad';
    default:
      return '';
  }
}
