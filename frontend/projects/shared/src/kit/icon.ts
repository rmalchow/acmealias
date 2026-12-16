import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, input } from '@angular/core';
import { createElement } from 'lucide';
import { ICONS, type IconName } from './icons';

/**
 * <app-icon name="delete" />: a Lucide icon at the size and colour of the surrounding text, decorative
 * (aria-hidden) unless `label` names it, then role="img". The idp's Icon, renamed (design D11).
 */
@Component({
  selector: 'app-icon',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.aria-hidden]': 'label() ? null : "true"',
    '[attr.role]': 'label() ? "img" : null',
    '[attr.aria-label]': 'label() || null',
  },
  styleUrl: './icon.css',
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly label = input<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    effect(() => {
      const svg = createElement(ICONS[this.name()], { 'stroke-width': 2, 'aria-hidden': 'true', focusable: 'false' });
      this.host.replaceChildren(svg);
    });
  }
}
