import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { t } from '../../kit/i18n';

/**
 * The two facts about wildcards that surprise people (D4). The domain editor states both next
 * to the input, whether or not the current value is valid.
 */
export const WILDCARD_NOTES = [
  '*.example.com does not cover example.com itself.',
  '*.example.com does not cover a.b.example.com — a wildcard matches exactly one label.',
] as const;

const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** lowercase, trim, drop the trailing root dot — mirrors `internal/dnsname`. */
export function normalizeDomain(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, '');
}

/** `*.example.com` -> `example.com`; anything else is returned unchanged. */
export function stripLeadingWildcard(name: string): string {
  return name.startsWith('*.') ? name.slice(2) : name;
}

/**
 * The wildcard for a name: `example.com` -> `*.example.com`, `shop.example.com` ->
 * `*.shop.example.com`. A name that is already a wildcard is returned without its star, which is
 * what makes it safe to call on whatever is in the field.
 *
 * It was called `counterpartDomain`, and "counterpart" is the reason: it is a word that means
 * nothing to somebody adding a domain, and it made the checkbox beside it unreadable. The concept
 * it named — "the other form, whichever way round you started" — is gone anyway, because the field
 * no longer holds a wildcard.
 *
 * Derivation only. The wildcard of a valid name can be invalid (`co.uk` -> `*.co.uk`), which is why
 * the server validates both and refuses the whole request if either fails.
 */
export function wildcardOf(name: string): string {
  const n = normalizeDomain(name);
  return n.startsWith('*.') ? n.slice(2) : '*.' + n;
}

export function challengeFqdn(name: string): string {
  return '_acme-challenge.' + stripLeadingWildcard(normalizeDomain(name));
}

/**
 * Mirrors `dnsname.Covers` (backend, design G8/2.3): does a TLS client asking for `host` land on
 * `pattern`'s certificate? Exactly one label beneath the wildcard's base, no more — `*.example.com`
 * covers `www.example.com` and does NOT cover `a.b.example.com`, which is what the wildcard's own
 * certificate would also refuse to present a name for.
 *
 * `pattern` is expected to be a wildcard (`*.example.com`); a non-wildcard pattern covers nothing,
 * since there is then no wildcard certificate for a second name to ride on.
 *
 * A courtesy only — the service re-runs this rule (2.3) and its message is what the console shows
 * on refusal, because a client-side "no" here and a server-side "no" for a different reason would
 * both look right and mean different things.
 */
export function coveredByWildcard(pattern: string, host: string): boolean {
  const base = normalizeDomain(pattern);
  if (!base.startsWith('*.')) return false;
  const under = base.slice(2);
  const h = normalizeDomain(host);
  if (!h.endsWith('.' + under)) return false;
  const label = h.slice(0, -('.' + under).length);
  return label.length > 0 && !label.includes('.');
}

/**
 * Returns the reason a domain name is unacceptable, or null if it is acceptable.
 *
 * ponytail: the one D4 rule not checked here is "the wildcard sits at a public suffix"
 * (`*.co.uk`). Deciding that needs the public suffix list, which is a ~30 kB payload and a
 * refresh obligation in the browser for a rule the server already enforces authoritatively with
 * `golang.org/x/net/publicsuffix`. A single-label base (`*.com`) is rejected here because it
 * needs no list; everything else falls to the server, whose reason is shown verbatim. Upgrade
 * path if that ever proves annoying: an endpoint that answers "is this a public suffix".
 */
export function domainNameProblem(raw: string): string | null {
  const name = normalizeDomain(raw);
  if (!name) return null;
  if (name.length > 253) return t('shared.domain.too_long');

  const labels = name.split('.');
  const wildcards = labels.filter((l) => l === '*').length;
  if (wildcards > 1)
    return t('shared.domain.wildcard_once');
  if (wildcards === 1 && labels[0] !== '*') return t('shared.domain.wildcard_leftmost');
  if (labels.some((l) => l !== '*' && l.includes('*'))) {
    return t('shared.domain.wildcard_exact');
  }

  const base = labels[0] === '*' ? labels.slice(1) : labels;
  if (labels[0] === '*' && base.length < 2) {
    return t('shared.domain.wildcard_base');
  }
  if (base.length < 2) return t('shared.domain.fqdn');

  for (const label of base) {
    if (!label) return t('shared.domain.empty_label');
    if (label.length > 63) return t('shared.domain.label_long', { label });
    if (!LABEL.test(label)) {
      return t('shared.domain.label_invalid', { label });
    }
  }
  return null;
}

/** Angular validator form of the above; the reason is in `errors['domainName']`. */
export const domainNameValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const value = control.value;
  if (typeof value !== 'string') return null;
  const problem = domainNameProblem(value);
  return problem ? { domainName: problem } : null;
};
