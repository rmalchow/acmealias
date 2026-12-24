import { ChangeDetectionStrategy, Component, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../i18n/i18n';

/**
 * <app-date-range [(from)]="from" [(to)]="to" (changed)="reload()" />: two native date inputs, From and
 * To (replaces nz-range-picker). Values are local calendar dates as 'yyyy-mm-dd' — what a date input
 * holds, and what the list endpoints take — or '' when cleared. The labels are message keys (common.from,
 * common.to). `changed` fires once per edit of either end.
 */
@Component({
  selector: 'app-date-range',
  imports: [FormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label>{{ 'common.from' | t }} <input type="date" name="from" [ngModel]="from()" (ngModelChange)="from.set($event)" (change)="changed.emit()" [max]="to() || null" /></label>
    <label>{{ 'common.to' | t }} <input type="date" name="to" [ngModel]="to()" (ngModelChange)="to.set($event)" (change)="changed.emit()" [min]="from() || null" /></label>
  `,
  styleUrl: './date-range.css',
})
export class DateRange {
  readonly from = model('');
  readonly to = model('');
  readonly changed = output<void>();
}
