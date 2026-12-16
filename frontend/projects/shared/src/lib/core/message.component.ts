import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { t } from '../../kit/i18n';

/** The shell's own two dead ends: an unknown route, and a route the user's roles do not cover. */
@Component({
  selector: 'app-message',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<h2>{{ heading }}</h2>
    <p>{{ detail }}</p>`,
})
export class MessageComponent {
  private readonly data = inject(ActivatedRoute).snapshot.data;
  readonly heading: string = this.data['heading'] ?? t('shared.message.not_found');
  readonly detail: string = this.data['detail'] ?? t('shared.message.no_page');
}
