import { CAAStatus, CertificateBand, DelegationStatus, Domain, DomainCheck, VerificationResult, t } from '@picoalias/shared';

/**
 * What a domain's row says about its records.
 *
 * This used to reduce a domain to one of three verdicts, reverse-engineering which results
 * belonged to it by matching names. Two collapses lived in that: `missing` and `incorrect` both
 * read as "not verified", and `undetermined` — our lookup failing — was shown to the customer as
 * their fault. Both are undone here (design D2, D4), and the association is no longer guessed:
 * the server answers per domain.
 *
 * CAA used to be excluded from a domain's verdict altogether, and that exclusion was right for a
 * single verdict — CAA is shared across every host on a registrable name, and its "absent is
 * fine" reading is the opposite of a CNAME's. It is reported here rather than hidden, because it
 * is reported on its own axis: what the record set PERMITS, never whether it exists (design D3).
 */

/** A chip: what is true, coloured by what it means, with a sentence for the tooltip. */
export interface StatusChip {
  label: string;
  colour: string;
  tooltip: string;
}

/**
 * What a DOT's tooltip says: the verdict, then the sentence behind it.
 *
 * A dot is labelled with the record TYPE and never with the verdict (design G3), so the word the
 * chip carries has nowhere else to go — and it is worth keeping, because "configured incorrectly"
 * ahead of the explanation is what makes a tooltip readable at a glance rather than a paragraph
 * to parse. The activation chip beside the dots still renders its label, which is why this is a
 * function here rather than a change to what the chips return.
 */
export function dotTitle(chip: StatusChip): string {
  return `${chip.label} — ${chip.tooltip}`;
}

/**
 * This domain's answer, or null when none has arrived.
 *
 * Keyed by domain id and not by name: a wildcard and its apex share one challenge name, so the
 * server sends each of them a row of its own carrying the state of the one delegation between
 * them. Matching on names here would put that answer on one row and leave the other reading
 * "absent" for a record that is published and correct.
 */
export function domainCheckFor(domainId: string, v: VerificationResult | null): DomainCheck | null {
  return v?.domains?.find((d) => d.domainId === domainId) ?? null;
}

/**
 * The five delegation states (design D2), coloured by WHO IS IN THE MIDDLE OF WHAT (G4).
 *
 * `domain-setup-feedback` made `missing` and `incorrect` both red, on the grounds that both mean
 * no certificate. That is still true, and it is not what the colour is for. `missing` is
 * overwhelmingly somebody who added the domain five minutes ago and has not published the record
 * yet — mid-task, doing the right thing, and it is the state every new domain passes through, so
 * red tells them they have made a mistake they have not made. `incorrect` is a record that
 * exists, looks finished, and will never work: it does not self-heal, nobody is coming back to
 * it, and it costs a certificate six weeks later. That one is red.
 *
 * THE RISK IS STATED RATHER THAN MITIGATED: a domain sitting at yellow for three weeks is
 * genuinely broken and yellow understates it. What catches that is the activation chip beside
 * these dots, which reads "waiting for delegation · Not looked at yet" and does not soften with
 * time. Ageing yellow into red after some interval is a change to this one function, and is not
 * made now because the interval would be invented rather than measured.
 */
export function delegationChip(status: DelegationStatus, hasAlias = true): StatusChip {
  switch (status) {
    case 'correct':
      return {
        label: t('console.status.cname_correct'),
        colour: 'green',
        tooltip: t('console.status.cname_correct_tip'),
      };
    case 'missing':
      return {
        label: t('console.status.cname_missing'),
        colour: 'orange',
        tooltip: t('console.status.cname_missing_tip'),
      };
    case 'incorrect':
      return {
        label: t('console.status.cname_incorrect'),
        colour: 'red',
        tooltip:
          t('console.status.cname_incorrect_tip'),
      };
    case 'undetermined':
      return {
        label: t('console.status.could_not_check'),
        colour: 'default',
        // Never "you", never a fault: the lookup is ours (design D4).
        tooltip: t('console.status.cname_undetermined_tip'),
      };
    default:
      return {
        label: t('console.status.not_checked'),
        colour: 'default',
        // A domain whose alias has gone missing has no target, so nothing is ever asked about it
        // and this chip would otherwise sit at "not checked" forever — the one state that can
        // stick permanently while reading as transient. Same label, because a sixth state would
        // break the five (design D2); a different sentence, because "we have not got round to it"
        // and "there is nothing to ask you for" are not the same claim, and the second one is ours.
        tooltip: hasAlias
          ? t('console.status.not_looked_tip')
          : t('console.status.no_alias_tip'),
      };
  }
}

/**
 * CAA by HOW MUCH IT LEAVES OPEN, which is a different scale from the one this used.
 *
 * The old scale asked whether issuance works, and on that scale absence is perfect: no CAA record
 * means any authority may issue, so ours may, so the dot was green. Every domain on the internet
 * without a CAA record was told it had nothing to do.
 *
 * The question a customer of THIS service should be asked is not whether their authority may issue
 * but who else may — and on a domain that has published the delegation CNAME, the honest list
 * includes us. That CNAME is what lets us answer a DNS-01 challenge for the name, and for its
 * wildcard, since a wildcard and its base share one challenge name. It is what the service is for
 * and it is not something we can hand back.
 *
 * One record bounds it: RFC 8657's `accounturi`, which pins issuance to a single ACME account. So:
 *
 *   grey   `not-published`   nothing published; any authority, any account
 *   grey   `unconstrained`   names the authority; every account there may issue, ours included
 *   red    `blocking`        published, and it locks OUT the authority the customer is using
 *   green  `correct`         names the authority AND an account
 *
 * ONLY `blocking` IS RED, because only it stops a certificate. The two greys are optional hardening
 * left undone (review round 2): painting them red put a red dot on every active domain while the one
 * thing that really blocked issuance — a CNAME not yet published — sat beside it in a calmer colour,
 * so the screen's loudest signal was its least urgent one. They stay two states with two labels
 * because they are two instructions: "publish a record" against "add accounturi to the one you have".
 * Green is the reward for doing it, and the tooltips still say plainly that without it we could issue.
 *
 * Green does NOT claim the account named is the customer's. Nothing in DNS says whose an account
 * URI is, and a chip that asserted it would be claiming something it cannot see.
 */
export function caaChip(status: CAAStatus): StatusChip {
  switch (status) {
    case 'correct':
      return {
        label: t('console.status.caa_correct'),
        colour: 'green',
        // Not "allowed" or "permitted": those are the words the console uses for what a CALLER
        // may do (NOT_PERMITTED renders in the same row), and a customer reading both in one
        // table should never have to work out which of the two a chip is about.
        tooltip:
          t('console.status.caa_correct_tip'),
      };
    case 'unconstrained':
      return {
        label: t('console.status.caa_unconstrained'),
        colour: 'default',
        tooltip:
          t('console.status.caa_unconstrained_tip'),
      };
    case 'not-published':
      return {
        label: t('console.status.caa_not_published'),
        colour: 'default',
        tooltip:
          t('console.status.caa_not_published_tip'),
      };
    case 'blocking':
      return {
        label: t('console.status.caa_blocking'),
        colour: 'red',
        tooltip:
          t('console.status.caa_blocking_tip'),
      };
    case 'undetermined':
      return {
        label: t('console.status.could_not_check'),
        colour: 'default',
        tooltip: t('console.status.caa_undetermined_tip'),
      };
    default:
      return {
        label: t('console.status.not_checked'),
        colour: 'default',
        tooltip: t('console.status.not_looked_tip'),
      };
  }
}

/**
 * The certificate dot, from the band the SERVICE computed (design G9).
 *
 * This switches on a string and computes nothing. The thresholds — 28 days and 7 — live in
 * `internal/certobserve` and reach the console banded, so that a console and an `adminctl` cannot
 * disagree about the same certificate because one of them was updated and the other was not.
 * NEVER band a `notAfter` here; there is no clock in this file for a reason.
 *
 * A FAILED HANDSHAKE IS GREY, NOT RED. It is the one place our own probe's failure meets a colour
 * scale, and red would claim the customer's node is broken when we cannot tell that apart from
 * our transit, their firewall dropping our source address, or a listener that is simply not on
 * 443 (G9). Grey says "we could not look", which is the only thing we know; the dialog carries
 * the address that failed, and the observation is recorded, so a run of failures shows up in the
 * history rather than as an absence.
 *
 * `uncovered` is red and is the most valuable red in this change: a certificate read perfectly
 * that does not cover the name we asked for is the "issued and never deployed" failure, the
 * "deployed to two nodes out of four" failure, and the "covers the names you had last month"
 * failure — every one of which the challenge history reports as a success.
 */
export function certificateChip(band: CertificateBand): StatusChip {
  switch (band) {
    case 'healthy':
      return {
        label: t('console.status.cert_valid'),
        colour: 'green',
        tooltip: t('console.status.cert_valid_tip'),
      };
    // The upper edge is 28 days and not 30 because every ACME client renews at 30 by default: a
    // certificate with 29 days left has just been told to renew and has not yet, which is exactly
    // when this band starts being informative.
    case 'approaching':
      return {
        label: t('console.status.cert_approaching'),
        colour: 'orange',
        tooltip: t('console.status.cert_approaching_tip'),
      };
    case 'urgent':
      return {
        label: t('console.status.cert_urgent'),
        colour: 'red',
        tooltip: t('console.status.cert_urgent_tip'),
      };
    case 'expired':
      return {
        label: t('console.status.cert_expired'),
        colour: 'red',
        tooltip: t('console.status.cert_expired_tip'),
      };
    case 'uncovered':
      return {
        label: t('console.status.cert_uncovered'),
        colour: 'red',
        tooltip:
          t('console.status.cert_uncovered_tip'),
      };
    case 'unexamined':
      return {
        label: t('console.status.cert_unexamined'),
        colour: 'default',
        // Never a verdict on their machine: we cannot tell a node that is down from our own
        // transit or a firewall that drops us (G9).
        tooltip:
          t('console.status.cert_unexamined_tip'),
      };
    default:
      return {
        label: t('console.status.cert_unobserved'),
        colour: 'default',
        tooltip: t('console.status.cert_unobserved_tip'),
      };
  }
}

/**
 * Whether we will publish challenges for this domain at all, from the two timestamps the service
 * stores (design domain-activation A1).
 *
 * This is a different question from the delegation chip above, and the two sit side by side
 * because they are answered by different things at different moments. The delegation chip is a
 * LIVE lookup made when the screen opened: it says what DNS says right now. This one is the
 * service's own record of what it has seen out of band, and it is the thing `/present` actually
 * consults — a domain can read "configured correctly" and still be waiting, for the few minutes
 * between publishing the record and the poller noticing it. Showing only the live answer would
 * make that gap look like a bug in us.
 *
 * WAITING IS NOT BROKEN (task 4.1). A domain added five minutes ago has never been seen, and the
 * customer is at that moment in the middle of publishing the record. It is phrased as an
 * expectation, never red and never the word "failed" — but it is amber, not blue: it is the one
 * state on the row that stops certificates and the one the customer can fix, so it is the one that
 * must stand out (review round 2; blue read as "for your information").
 *
 * Nothing here ever implies the domain will be switched off. It cannot be: activation is one-way
 * (A3), and a delegation that has stopped resolving costs renewals, not the domain.
 */
export function activationChip(d: Domain): StatusChip {
  if (!d.lastSuccessAt) {
    return {
      label: t('console.status.act_waiting'),
      colour: 'orange',
      tooltip:
        t('console.status.act_waiting_tip'),
    };
  }
  // Parsed rather than compared as strings: the service sends RFC 3339, which admits a numeric
  // offset as well as `Z` and a variable number of fractional digits, so `>` on the text would
  // put a domain into the wrong state whenever the two stamps were written in different
  // representations. Two Date parses per row is not a cost worth being clever about.
  if (d.lastCheckedAt && Date.parse(d.lastCheckedAt) > Date.parse(d.lastSuccessAt)) {
    return {
      label: t('console.status.act_not_resolving'),
      // Orange, not red: this domain still works in every sense we control. Something in DNS
      // changed and its next renewal will fail, which is worth saying loudly and is not a failure
      // of the domain's setup here.
      colour: 'orange',
      tooltip:
        t('console.status.act_not_resolving_tip'),
    };
  }
  return {
    label: t('console.status.act_active'),
    colour: 'green',
    tooltip: t('console.status.act_active_tip'),
  };
}
