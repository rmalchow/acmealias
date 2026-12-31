import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * The PicoAlias logo: a 3:2 card (34.704 x 23.136, the corners radius 3) with the figures "53" cut out of it, so they are
 * transparent. One colour: the card takes the page's colour (currentColor), the figures show what is behind the card. The
 * outline is the card and the two digits as one path, filled evenodd, so the digits are holes and need no mask or id.
 * The shape is the same footprint as the PicoIDP and PicoGit marks: the top bar draws it at its own height, 71% wide.
 *
 * Decorative: the wordmark beside it, or a link's label, names the product.
 */
@Component({
  selector: 'pico-alias-mark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[style.height]': 'size()' },
  styles: `
    /* A square as high as the bar, or as the bar sets it (--pico-alias-mark-height, the top bar's smaller mark); the mark centred in it at 71% width. */
    :host { display: flex; flex: none; align-items: center; justify-content: center; height: var(--pico-alias-mark-height, var(--topbar-height)); aspect-ratio: 1; color: var(--brand-ink, var(--color-primary)); }
    svg { display: block; width: 71%; height: auto; }
  `,
  template: `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34.704 23.136" fill="currentColor" focusable="false">
      <path fill-rule="evenodd" d="M3 0H31.704A3 3 0 0 1 34.704 3V20.136A3 3 0 0 1 31.704 23.136H3A3 3 0 0 1 0 20.136V3A3 3 0 0 1 3 0ZM16.956 14.057Q16.956 14.679 16.899 15.245Q16.824 16.696 15.872 17.507Q14.92 18.318 13.317 18.318Q11.809 18.318 10.885 17.564Q9.961 16.81 9.772 15.32L9.716 14.792Q9.716 14.566 9.942 14.566H12.148Q12.374 14.566 12.393 14.792Q12.393 14.905 12.431 15.094Q12.601 16.037 13.317 16.037Q13.694 16.037 13.93 15.782Q14.166 15.527 14.241 15.075Q14.298 14.585 14.298 14.038Q14.298 13.642 14.222 13.076Q14.147 12.643 13.911 12.416Q13.675 12.19 13.317 12.19Q12.601 12.19 12.393 12.85Q12.337 13.058 12.148 13.058H9.923Q9.829 13.058 9.763 12.992Q9.697 12.926 9.697 12.831V5.195Q9.697 5.101 9.763 5.035Q9.829 4.969 9.923 4.969H16.579Q16.673 4.969 16.739 5.035Q16.805 5.101 16.805 5.195V7.024Q16.805 7.118 16.739 7.184Q16.673 7.25 16.579 7.25H12.45Q12.355 7.25 12.355 7.345V10.512Q12.355 10.569 12.393 10.588Q12.431 10.606 12.469 10.55Q12.789 10.229 13.223 10.06Q13.656 9.89 14.147 9.89Q15.353 9.89 16.079 10.682Q16.805 11.474 16.881 12.888Q16.956 13.604 16.956 14.057ZM25.007 13.981Q25.007 14.811 24.932 15.396Q24.781 16.753 23.885 17.536Q22.99 18.318 21.481 18.318Q19.916 18.318 18.936 17.488Q17.955 16.659 17.88 15.282Q17.823 14.773 17.823 14.189Q17.823 13.963 18.05 13.963H20.256Q20.482 13.963 20.482 14.189Q20.482 14.622 20.538 15Q20.595 15.49 20.84 15.763Q21.085 16.037 21.481 16.037Q21.858 16.037 22.103 15.773Q22.349 15.509 22.424 15.056Q22.48 14.396 22.48 13.699Q22.48 12.812 22.386 12.303Q22.311 11.87 22.075 11.634Q21.839 11.398 21.481 11.398Q21.198 11.398 20.916 11.643Q20.802 11.719 20.765 11.719Q20.689 11.719 20.595 11.625L19.464 10.474Q19.388 10.399 19.388 10.305Q19.388 10.229 19.445 10.154L21.726 7.345Q21.764 7.307 21.745 7.269Q21.726 7.231 21.67 7.231H18.276Q18.182 7.231 18.116 7.165Q18.05 7.099 18.05 7.005V5.195Q18.05 5.101 18.116 5.035Q18.182 4.969 18.276 4.969H24.762Q24.856 4.969 24.922 5.035Q24.988 5.101 24.988 5.195V7.081Q24.988 7.231 24.894 7.363L22.782 10.022Q22.763 10.06 22.763 10.097Q22.763 10.135 22.801 10.135Q23.631 10.21 24.206 10.889Q24.781 11.568 24.913 12.586Q25.007 13.303 25.007 13.981Z" />
    </svg>
  `,
})
export class PicoAliasMark {
  /** Set by the signed-out page to draw the mark at a size of its own; the top bar sets none. */
  readonly size = input<string | null>(null);
  /** Set by the kit's top bar; the mark has no baseline of its own to align, so it is not used. */
  readonly onBaseline = input(false);
}
