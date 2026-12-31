import { Account, accountIcon, accountLabel } from '@picoalias/shared';
import { IconName } from '@pico/pico-uikit';

/**
 * The accounts matching what was typed in a filter, the personal one first.
 *
 * One rule for the picker and the switcher, which are on screen together once an account is
 * selected: a filter that finds an account in one and not in the other is the drift a second copy
 * would bring.
 *
 * The DISPLAYED word is matched too, not only the stored one. The personal account is shown as
 * "Personal" and its stored name is derived from an address nobody would think to type, so without
 * this the one account everybody has is the one the filter cannot find.
 *
 * Personal first: it is the one account everybody has, and the one a new user means.
 */
export function filterAccounts(accounts: readonly Account[], query: string): Account[] {
  const q = query.trim().toLowerCase();
  const rows = accounts.filter(
    (a) =>
      !q ||
      accountLabel(a).toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      a.slug.toLowerCase().includes(q),
  );
  return [...rows].sort((a, b) => Number(b.kind === 'personal') - Number(a.kind === 'personal'));
}

/**
 * `accountIcon` as a kit icon name. The shared rule still returns a string (it predates
 * the kit); both names it returns, `user` and `team`, are in the kit's map.
 */
export function accountIconName(a: Pick<Account, 'kind'>): IconName {
  return accountIcon(a) as IconName;
}
