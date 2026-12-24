import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@pico/pico-uikit';
import type { IconName } from '@pico/pico-uikit';

/**
 * The four kinds an entity is drawn in (docs/proposals/uikit/chips.html, section 2). One kind, one colour:
 * a person is always blue, a team violet-grey, a project amber, a domain, challenge or key teal. The colour
 * names the kind, never a state; a state is a pill.
 */
export type ChipKind = 'user' | 'group' | 'folder' | 'client';

/** The icon a kind is drawn with when the entity does not say otherwise. */
const ICON_OF_KIND: Record<ChipKind, IconName> = {
  user: 'user',
  group: 'users',
  folder: 'folders',
  client: 'globe',
};

/**
 * <app-chip kind="folder" [name]="p.name" [link]="['/projects', p.id]" [explain]="p.slug" [stretch]="true">…pills…</app-chip>
 *
 * The one chip every screen draws a named entity with: an icon in a tinted circle, the name, then one
 * muted line. The name is a link only when the entity has a page (`link`); with `stretch` the link covers
 * its whole row (the row is a `.kit-data-row` that `app-kit.css` makes clickable). Pills (at most two) go
 * in the content, after the name. A path (`account › project`) is the optional `path` line above the explain.
 *
 * It draws the kit's chip classes (`kit-chip`, `kit-k-<kind>`), so the markup is the kit's, and the colour
 * comes from the kind alone.
 */
@Component({
  selector: 'app-chip',
  imports: [Icon, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': "'kit-chip kit-chip-list kit-k-' + kind()" },
  template: `
    <span class="kit-chip-ico" aria-hidden="true"><kit-icon [name]="iconName()" /></span>
    <span class="kit-chip-body">
      <span class="kit-chip-l1">
        @if (link(); as to) {
          <a class="kit-chip-name" [class.kit-row-link]="stretch()" [routerLink]="to">{{ name() }}</a>
        } @else {
          <span class="kit-chip-name">{{ name() }}</span>
        }
        <ng-content />
      </span>
      @if (path()) {
        <span class="kit-chip-path"><span>{{ path() }}</span></span>
      }
      @if (explain()) {
        <span class="kit-chip-l3">{{ explain() }}</span>
      }
    </span>
  `,
})
export class EntityChip {
  readonly kind = input.required<ChipKind>();
  readonly name = input.required<string>();
  /** The entity's page, as a routerLink; null when it has none (the name is then plain text). */
  readonly link = input<unknown[] | null>(null);
  /** An icon that replaces the kind's (a team and a person share a kind, a challenge and a key do too). */
  readonly icon = input<IconName | null>(null);
  /** The muted line under the name: an email, a slug, a count. */
  readonly explain = input<string | null>(null);
  /** Where the entity sits: `Harbor Example Ltd › shop`. */
  readonly path = input<string | null>(null);
  /** The name's link covers the whole row (the row opens the entity). */
  readonly stretch = input(false);

  protected readonly iconName = computed(() => this.icon() ?? ICON_OF_KIND[this.kind()]);
}
