import type { IconName } from '@pico/pico-uikit';
import { t } from '@picoalias/shared';

/**
 * The audit vocabulary in people's words (backend/internal/authz/vocab.go is the source).
 *
 * The log stores machine identifiers — `lb_node.delete`, `api_key` — and they stay in a tooltip and
 * in the expanded row, where somebody matching an entry against a log line needs them. The row
 * itself says "Node deleted" beside a server icon.
 *
 * The words are keys (ci-ux 5.2): a table names every key, so the compiler checks each one, and the
 * text is looked up when it is shown, after the language is chosen.
 */

/** Object types: label key and icon. `load_balancer` is absent: it is no longer written (vocab.go). */
export const OBJECT_TYPES: { value: string; labelKey: string; icon: IconName }[] = [
  { value: 'project', labelKey: 'console.audit.object.project', icon: 'folders' },
  { value: 'lb_node', labelKey: 'console.audit.object.node', icon: 'server' },
  { value: 'domain', labelKey: 'console.audit.object.domain', icon: 'globe' },
  { value: 'alias', labelKey: 'console.audit.object.alias', icon: 'external-link' },
  { value: 'api_key', labelKey: 'console.audit.object.api_key', icon: 'key' },
  { value: 'session', labelKey: 'console.audit.object.session', icon: 'log-in' },
  { value: 'role', labelKey: 'console.audit.object.role', icon: 'shield' },
  { value: 'member', labelKey: 'console.audit.object.member', icon: 'user' },
  { value: 'invitation', labelKey: 'console.audit.object.invitation', icon: 'mail' },
  { value: 'account', labelKey: 'console.audit.object.account', icon: 'users' },
];

/** Actions, grouped by the object they are about, for the filter's option groups. */
export const ACTION_GROUPS: { labelKey: string; actions: { value: string; labelKey: string }[] }[] = [
  {
    labelKey: 'console.audit.group.projects',
    actions: [
      { value: 'project.create', labelKey: 'console.audit.event.project_create' },
      { value: 'project.update', labelKey: 'console.audit.event.project_update' },
      { value: 'project.delete', labelKey: 'console.audit.event.project_delete' },
    ],
  },
  {
    labelKey: 'console.audit.group.nodes',
    actions: [
      { value: 'lb_node.create', labelKey: 'console.audit.event.lb_node_create' },
      { value: 'lb_node.update', labelKey: 'console.audit.event.lb_node_update' },
      { value: 'lb_node.delete', labelKey: 'console.audit.event.lb_node_delete' },
    ],
  },
  {
    labelKey: 'console.audit.group.domains',
    actions: [
      { value: 'domain.create', labelKey: 'console.audit.event.domain_create' },
      { value: 'domain.delete', labelKey: 'console.audit.event.domain_delete' },
      { value: 'alias.create', labelKey: 'console.audit.event.alias_create' },
      { value: 'alias.delete', labelKey: 'console.audit.event.alias_delete' },
    ],
  },
  {
    labelKey: 'console.audit.group.keys',
    actions: [
      { value: 'apikey.create', labelKey: 'console.audit.event.apikey_create' },
      { value: 'apikey.rotate', labelKey: 'console.audit.event.apikey_rotate' },
      { value: 'apikey.restrict', labelKey: 'console.audit.event.apikey_restrict' },
      { value: 'apikey.expiry_change', labelKey: 'console.audit.event.apikey_expiry_change' },
      { value: 'apikey.revoke', labelKey: 'console.audit.event.apikey_revoke' },
      { value: 'apikey.expire', labelKey: 'console.audit.event.apikey_expire' },
    ],
  },
  {
    labelKey: 'console.audit.group.people',
    actions: [
      { value: 'member.add', labelKey: 'console.audit.event.member_add' },
      { value: 'member.remove', labelKey: 'console.audit.event.member_remove' },
      { value: 'member.assign_role', labelKey: 'console.audit.event.member_assign_role' },
      { value: 'role.create', labelKey: 'console.audit.event.role_create' },
      { value: 'role.update', labelKey: 'console.audit.event.role_update' },
      { value: 'role.delete', labelKey: 'console.audit.event.role_delete' },
      { value: 'invitation.create', labelKey: 'console.audit.event.invitation_create' },
      { value: 'invitation.resend', labelKey: 'console.audit.event.invitation_resend' },
      { value: 'invitation.revoke', labelKey: 'console.audit.event.invitation_revoke' },
      { value: 'invitation.accept', labelKey: 'console.audit.event.invitation_accept' },
      { value: 'invitation.decline', labelKey: 'console.audit.event.invitation_decline' },
      { value: 'invitation.expire', labelKey: 'console.audit.event.invitation_expire' },
      { value: 'session.revoke', labelKey: 'console.audit.event.session_revoke' },
    ],
  },
  {
    labelKey: 'console.audit.group.account',
    actions: [
      { value: 'account.create', labelKey: 'console.audit.event.account_create' },
      { value: 'account.select', labelKey: 'console.audit.event.account_select' },
      { value: 'account.transfer', labelKey: 'console.audit.event.account_transfer' },
    ],
  },
];

const ACTION_LABELS = new Map(ACTION_GROUPS.flatMap((g) => g.actions.map((a) => [a.value, a.labelKey] as const)));
const TYPES = new Map(OBJECT_TYPES.map((o) => [o.value, o]));
const PAST: Record<string, string> = {
  create: 'console.audit.past.create',
  update: 'console.audit.past.update',
  delete: 'console.audit.past.delete',
};

/**
 * "Node deleted". An action this table does not know (an old `load_balancer.create`, a word added to
 * the service later) is still said in words: its object and its verb, from the identifier.
 */
export function eventLabel(action: string): string {
  const known = ACTION_LABELS.get(action);
  if (known) return t(known);
  const [obj, verb = ''] = action.split('.');
  const type = TYPES.get(obj);
  const noun = (type ? t(type.labelKey) : obj.replace(/_/g, ' ')).toLowerCase();
  const past = PAST[verb] ? t(PAST[verb]) : verb.replace(/_/g, ' ');
  const words = t('console.audit.event_fallback', { noun, verb: past }).trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function objectIcon(type: string): IconName {
  if (type === 'load_balancer') return 'server';
  return TYPES.get(type)?.icon ?? 'history';
}

export function objectTypeLabel(type: string): string {
  const known = TYPES.get(type);
  return known ? t(known.labelKey) : type.replace(/_/g, ' ');
}

/** Field names in an entry's before/after, said as labels. Unknown keys are split from camelCase. */
const FIELD_LABELS: Record<string, string> = {
  projectId: 'console.audit.field.project',
  label: 'console.audit.field.name',
  roleId: 'console.audit.field.role',
  roleName: 'console.audit.field.role',
  ipv4: 'console.audit.field.ipv4',
  ipv6: 'console.audit.field.ipv6',
  fqdn: 'console.audit.field.domain',
  restrictToNodes: 'console.audit.field.only_from_nodes',
  expiresAt: 'console.audit.field.expires',
  createdAt: 'console.audit.field.created',
  disabledAt: 'console.audit.field.revoked',
  lastUsedAt: 'console.audit.field.last_used',
  displayPrefix: 'console.audit.field.display_prefix',
};

/**
 * Fields that are the service's bookkeeping rather than what somebody changed: kept behind the
 * expanded row's "All fields", where somebody matching an entry against the database still finds
 * them. Any `…Id` but the two that are said in words (project, role) is one.
 */
const INTERNAL_FIELDS = new Set(['displayPrefix', 'kind', 'lastUsedAt', 'identifier', 'subject', 'userId', 'accountId']);

export function isInternalField(key: string): boolean {
  return INTERNAL_FIELDS.has(key) || (/Id$/.test(key) && key !== 'projectId' && key !== 'roleId');
}

export function fieldLabel(key: string): string {
  if (FIELD_LABELS[key]) return t(FIELD_LABELS[key]);
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
