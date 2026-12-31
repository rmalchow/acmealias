import { ChangeDetectionStrategy, Component, computed, viewChild } from '@angular/core';
import { PageHeaderComponent, StaffDomainsTable, TranslatePipe, t, type Crumb } from '@picoalias/shared';

/** The start screen (staff-activity D11): every domain, across accounts. */
@Component({
  selector: 'app-staff-domains',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, StaffDomainsTable, TranslatePipe],
  template: `
    <app-page-header [crumbs]="crumbs()" [title]="'admin.nav.domains' | t" [subtitle]="subtitle()" />
    <app-staff-domains-table />
  `,
})
export class DomainsComponent {
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: t('admin.nav.domains') }]);
  private readonly table = viewChild(StaffDomainsTable);

  /**
   * The rows the list holds (challenge names, the unit of every staff count) and the period counted;
   * "0 of 13 domains" while a filter narrows it.
   */
  protected readonly subtitle = computed(() => {
    const table = this.table();
    return table ? `${table.countLine()} · ${t('admin.period.last_days', { days: table.days() })}` : '';
  });
}
