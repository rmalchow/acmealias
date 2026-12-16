import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Up to two letters for a person's name: the first letters of its first and last words, or of the
 * part before the @ when the name is an address. "Ada Lovelace" → "AL", "dana@corp.example" → "D".
 */
export function initials(name: string): string {
  const base = name.includes('@') && !name.includes(' ') ? name.split('@')[0] : name;
  const words = base.split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : '';
  return (first + last).toUpperCase();
}

/**
 * <app-avatar name="Ada Lovelace" />: a circle with the person's initials, the trigger of a user menu
 * (design D7). Decorative: the name is always said in text or in the trigger's aria-label beside it.
 */
@Component({
  selector: 'app-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `{{ letters() }}`,
  styleUrl: './avatar.css',
})
export class Avatar {
  readonly name = input.required<string>();
  protected readonly letters = computed(() => initials(this.name()));
}
