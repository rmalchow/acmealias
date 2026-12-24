import type { IconName } from '@pico/pico-uikit';

/** One destination in a side navigation: the route, what the person reads, and its kit icon. */
export interface NavItem {
  path: string;
  label: string;
  icon?: IconName;
}
