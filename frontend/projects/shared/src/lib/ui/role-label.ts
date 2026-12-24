/**
 * A role's name as people read it: "CONFIG_ADMIN" → "Config admin", "operators" → "Operators".
 *
 * The stored name is a code (the default roles are SCREAMING_SNAKE, and the audit log and /me carry
 * it as it is), so the screens that show roles (the roster, the role list, system keys, the audit
 * log's actor) say it in sentence case and keep the code in a tooltip.
 */
export function roleLabel(name: string | null | undefined): string {
  if (!name) return '';
  const words = name.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
