/** JSON shapes for roles, grants and membership (`backend/internal/httpapi/admin_accounts.go`). */

/**
 * One grant a role or key holds: [type, identifier, action] plus the inheritance flag.
 *
 * The identifier has exactly TWO forms — a wildcard (`objectId` absent) or one object id. A third,
 * a typed predicate, was carried as an always-null slot for a while after the DNS product it was
 * built for went; migration 000003 dropped the column, so nothing can produce one.
 */
export interface Grant {
  type: string;
  objectId?: string | null;
  action: string;
  inheritable: boolean;
  /** The grant written the way the design writes them, so a listing needs no assembly. */
  summary?: string;
}

export interface Role {
  id: string;
  name: string;
  description: string;
  /**
   * The account's fixed role: every action on every object of that account. Uneditable and
   * undeletable, and always with at least one member — it is the way back into an account, so
   * nothing may take it away one edit at a time.
   */
  unrestricted: boolean;
  grants: Grant[];
}

export interface Member {
  id: string;
  userId: string;
  subject: string;
  displayName: string;
  /**
   * The address this person signs in with, learned from the identity provider's id token.
   *
   * ABSENT for somebody this service has never seen sign in — a member added by subject from the
   * command line, before they first arrive. The roster renders the name alone in that case rather
   * than an empty pair of brackets.
   */
  email?: string;
  /**
   * ABSENT for a member who holds no role.
   *
   * That is somebody who accepted an invitation and is waiting for one to be assigned, and it is
   * a legal state rather than a broken row: an invitation offers membership and names no role, so
   * "in the account" and "allowed to do things in the account" became two steps. Such a member is
   * authorised for NOTHING until the second step happens.
   *
   * Optional rather than an empty string, so the screen can tell "no role" from "a role whose
   * name did not load" — the first is a state to act on and the second is a bug.
   */
  roleId?: string | null;
  roleName?: string;
  /**
   * The person who owns this account. Exactly one member does, always.
   *
   * They cannot be removed from the unrestricted role — the account has to be transferred first —
   * so the roster labels them rather than offering a Remove button the service answers 409 to.
   */
  owner: boolean;
}

/** The wildcard, spelled once. */
export const ANY = '*';

/*
 * The words of this file are keys (ci-ux 5.2): each entry names its text key, and the screen turns it into
 * text with t() when it shows it. A constant cannot call t() at load time, before the language is chosen.
 */

/** The object types a grant can name. */
export const OBJECT_TYPES = [
  { value: ANY, labelKey: 'console.roles.object.any' },
  { value: 'project', labelKey: 'console.roles.object.project' },
  { value: 'lb_node', labelKey: 'console.roles.object.node' },
  { value: 'domain', labelKey: 'console.roles.object.domain' },
  { value: 'alias', labelKey: 'console.roles.object.alias' },
  { value: 'api_key', labelKey: 'console.roles.object.api_key' },
];

/** The actions a grant can confer, in the vocabulary the service authorizes against. */
export const ACTIONS = [
  { value: ANY, labelKey: 'console.roles.action.any' },
  { value: 'inventory.view', labelKey: 'console.roles.action.inventory_view' },
  { value: 'inventory.write', labelKey: 'console.roles.action.inventory_write' },
  { value: 'dns.plan', labelKey: 'console.roles.action.dns_plan' },
  { value: 'key.write', labelKey: 'console.roles.action.key_write' },
  { value: 'key.secret.view', labelKey: 'console.roles.action.key_secret_view' },
  { value: 'challenge.publish', labelKey: 'console.roles.action.challenge_publish' },
  { value: 'challenge.withdraw', labelKey: 'console.roles.action.challenge_withdraw' },
];

/** One column of the role matrix: an area of the product, and the levels a grant can give in it. */
export interface GrantArea {
  labelKey: string;
  levels: { action: string; labelKey: string; tone: '' | 'info' | 'warn'; titleKey: string }[];
}

/**
 * The grant actions (backend/internal/authz/permissions.go, plus the two challenge actions) grouped
 * by what they are about, so a role reads as a row of a matrix — Inventory: view, edit; Keys: edit,
 * secret — rather than as a heap of codes. `inventory.view` also opens the audit log (the service
 * authorizes both with it), which its tooltip says rather than a column of its own that would only
 * ever repeat Inventory's.
 */
export const GRANT_AREAS: GrantArea[] = [
  {
    labelKey: 'console.roles.area.projects',
    levels: [{ action: 'project.admin', labelKey: 'console.roles.level.project_admin', tone: 'warn', titleKey: 'console.roles.level_title.project_admin' }],
  },
  {
    labelKey: 'console.roles.area.inventory',
    levels: [
      { action: 'inventory.view', labelKey: 'console.roles.level.inventory_view', tone: '', titleKey: 'console.roles.level_title.inventory_view' },
      { action: 'inventory.write', labelKey: 'console.roles.level.inventory_write', tone: 'info', titleKey: 'console.roles.level_title.inventory_write' },
    ],
  },
  {
    labelKey: 'console.roles.area.dns_checks',
    levels: [{ action: 'dns.plan', labelKey: 'console.roles.level.dns_plan', tone: 'info', titleKey: 'console.roles.level_title.dns_plan' }],
  },
  {
    labelKey: 'console.roles.area.keys',
    levels: [
      { action: 'key.write', labelKey: 'console.roles.level.key_write', tone: 'info', titleKey: 'console.roles.level_title.key_write' },
      { action: 'key.secret.view', labelKey: 'console.roles.level.key_secret', tone: 'warn', titleKey: 'console.roles.level_title.key_secret' },
    ],
  },
  {
    labelKey: 'console.roles.area.challenges',
    levels: [
      { action: 'challenge.publish', labelKey: 'console.roles.level.challenge_publish', tone: 'info', titleKey: 'console.roles.level_title.challenge_publish' },
      { action: 'challenge.withdraw', labelKey: 'console.roles.level.challenge_withdraw', tone: 'info', titleKey: 'console.roles.level_title.challenge_withdraw' },
    ],
  },
];
