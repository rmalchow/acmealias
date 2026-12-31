import { Routes } from '@angular/router';

/**
 * The staff console's screens (staff-activity D11): four lists and three drill-downs, all read-only; and the instance theme, the one screen that changes anything.
 *
 * There is no `accountGuard` here, and that absence is the whole difference between the two
 * applications: a member of staff does not act *inside* an account, they look *across* accounts. What
 * gates every screen is being staff, decided by the service on every request; the shell renders no
 * outlet at all for a session that is not (the refusal screen), so no screen ever asks for data then.
 */
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'domains' },
  { path: 'domains', title: 'Domains', loadComponent: () => import('./domains.component').then((m) => m.DomainsComponent) },
  { path: 'domains/:id', title: 'Domain', loadComponent: () => import('./domain.component').then((m) => m.DomainComponent) },
  { path: 'accounts', title: 'Accounts', loadComponent: () => import('./accounts.component').then((m) => m.AccountsComponent) },
  { path: 'accounts/:id', title: 'Account', loadComponent: () => import('./account.component').then((m) => m.AccountComponent) },
  { path: 'people', title: 'People', loadComponent: () => import('./people.component').then((m) => m.PeopleComponent) },
  { path: 'people/:id', title: 'Person', loadComponent: () => import('./person.component').then((m) => m.PersonComponent) },
  { path: 'log', title: 'Staff log', loadComponent: () => import('./staff-log.component').then((m) => m.StaffLogComponent) },
  { path: 'theme', title: 'Appearance', loadComponent: () => import('./theme.component').then((m) => m.ThemePage) },
  { path: '**', redirectTo: 'domains' },
];
