import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Footer } from '@pico/pico-uikit';

/**
 * The footer of every PicoAlias app (the customer console and the staff console): the same line, the product's name and
 * the source repository's link, from the kit's footer. An app shows it at the end of its content, never its own markup.
 */
@Component({
  selector: 'app-footer',
  imports: [Footer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<kit-footer name="PicoAlias" githubHref="https://git.rand0m.me/share/picoalias" githubLabel="GitHub" />`,
})
export class AppFooterComponent {}
