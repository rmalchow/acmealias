import { HelpHintComponent } from '@picoalias/shared';
import { TestBed } from '@angular/core/testing';
import { Domain, DomainCheck } from '@picoalias/shared';
import { DnsRecordsPanelComponent } from './dns-records-panel.component';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@picoalias/shared';
import { CONSOLE_MESSAGES } from '../../messages';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

function domain(over: Partial<Domain> = {}): Domain {
  return {
    id: 'd-1',
    projectId: '7',
    name: 'shop.example.com',
    challengeName: '_acme-challenge.shop.example.com',
    aliasId: 'a-1',
    aliasLabel: 'k7f2q',
    createdAt: '2026-01-01T00:00:00Z',
    lastCheckedAt: null,
    lastSuccessAt: null,
    observeTls: false,
    tlsTestHost: null,
    cnameTarget: 'k7f2q.edgedns.cloud',
    expectedCaa: [
      '0 issue "letsencrypt.org; accounturi=YOUR-ACME-ACCOUNT-URL"',
      '0 issuewild "letsencrypt.org; accounturi=YOUR-ACME-ACCOUNT-URL"',
    ],
    caaName: 'example.com',
    ...over,
  } as Domain;
}

function build(domains: Domain[], checks: DomainCheck[] | null = null): DnsRecordsPanelComponent {
  TestBed.configureTestingModule({
    imports: [DnsRecordsPanelComponent],
  });
  const fixture = TestBed.createComponent(DnsRecordsPanelComponent);
  fixture.componentRef.setInput('domains', domains);
  fixture.componentRef.setInput('checks', checks);
  fixture.detectChanges();
  return fixture.componentInstance;
}

describe('DnsRecordsPanelComponent', () => {
  it('prints every record before anything has been asked of DNS', () => {
    // The half a customer setting a domain up actually needs, and it costs no lookup: what to
    // publish is a property of the domain. Waiting for a check to show it would be waiting on a
    // query to answer a question the query has nothing to do with.
    const c = build([domain()]);

    expect(c.delegations().length).toBe(1);
    expect(c.caa().length).toBe(1);
    expect(c.delegationChecked()).toBe(false);
    expect(c.caaChecked()).toBe(false);
    expect(c.delegations()[0].chip).toBeNull();
    expect(c.caa()[0].chip).toBeNull();
  });

  it('prints a whole zone-file line, with the trailing dot the target needs', () => {
    // Without the dot a provider that appends the zone turns the alias into
    // k7f2q.edgedns.cloud.shop.example.com, which is the commonest way this gets published wrong.
    const line = build([domain()]).delegations()[0].expected[0];
    expect(line).toBe('_acme-challenge.shop.example.com.  300  IN  CNAME  k7f2q.edgedns.cloud.');
  });

  it('keeps the zone file closed, and once open shows every line of both lists in one text area', () => {
    TestBed.configureTestingModule({ imports: [DnsRecordsPanelComponent] });
    const fixture = TestBed.createComponent(DnsRecordsPanelComponent);
    fixture.componentRef.setInput('domains', [domain()]);
    fixture.componentRef.setInput('checks', null);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('textarea.acme-zone-text')).toBeNull();
    expect(el.querySelector('.acme-zone-toggle')!.getAttribute('aria-expanded')).toBe('false');

    el.querySelector<HTMLButtonElement>('.acme-zone-toggle')!.click();
    fixture.detectChanges();
    const area = el.querySelector<HTMLTextAreaElement>('textarea.acme-zone-text')!;
    expect(area.readOnly).toBe(true);
    expect(area.rows).toBe(6);
    const lines = area.value.split('\n');
    expect(lines[0]).toBe('_acme-challenge.shop.example.com.  300  IN  CNAME  k7f2q.edgedns.cloud.');
    expect(lines.length).toBe(3);
  });

  it('offers the name and the target as separate values, the way a provider form asks for them', () => {
    const c = build([domain()]);
    const row = c.delegations()[0];
    expect(row.name).toBe('_acme-challenge.shop.example.com');
    expect(row.values).toEqual(['k7f2q.edgedns.cloud.']);
    const caa = c.caa()[0];
    expect(caa.values[0]).toBe('0 issue "letsencrypt.org; accounturi=YOUR-ACME-ACCOUNT-URL"');
  });

  it('lets a long name wrap only after a dot, never inside a label', () => {
    TestBed.configureTestingModule({ imports: [DnsRecordsPanelComponent] });
    const fixture = TestBed.createComponent(DnsRecordsPanelComponent);
    fixture.componentRef.setInput('domains', [domain()]);
    fixture.detectChanges();
    const name = fixture.nativeElement.querySelector('.kit-data-row[data-record] .kit-data-cell .acme-wrap') as HTMLElement;
    const segs = Array.from(name.querySelectorAll('.acme-seg')).map((e) => e.textContent);
    expect(segs).toEqual(['_acme-challenge.', 'shop.', 'example.', 'com']);
    expect(name.querySelectorAll('wbr').length).toBe(4);
  });

  it('puts the CAA record at the registrable name the service named, not at the host', () => {
    const row = build([domain()]).caa()[0];
    expect(row.name).toBe('example.com');
    expect(row.expected[0]).toContain('example.com.  300  IN  CAA  0 issue ');
    expect(row.expected[1]).toContain('issuewild');
    // The placeholder is the point: an account URI lives in the customer's ACME client and we
    // cannot see it. A plausible-looking URL here would lock somebody out of their own domain.
    expect(row.expected[0]).toContain('YOUR-ACME-ACCOUNT-URL');
  });

  it('gives a wildcard and its base one delegation row and one CAA row', () => {
    // They derive the same challenge name and sit under the same registrable name, so both are
    // one record. Two rows would be two places to publish it, one of them wrong.
    const c = build([
      domain({ id: 'd-1', name: 'example.com', challengeName: '_acme-challenge.example.com' }),
      domain({ id: 'd-2', name: '*.example.com', challengeName: '_acme-challenge.example.com' }),
    ]);

    expect(c.delegations().length).toBe(1);
    expect(c.delegations()[0].covers).toEqual(['example.com', '*.example.com']);
    expect(c.caa().length).toBe(1);
    expect(c.caa()[0].covers.length).toBe(2);
  });

  it('colours the rows once a check has answered, and prints what it found', () => {
    const checks: DomainCheck[] = [
      {
        domainId: 'd-1',
        name: 'shop.example.com',
        challengeName: '_acme-challenge.shop.example.com',
        aliasId: 'a-1',
        delegation: { name: '_acme-challenge.shop.example.com', status: 'correct', found: 'k7f2q.edgedns.cloud.' },
        caa: { name: 'example.com', status: 'unconstrained', found: 'letsencrypt.org' },
      },
    ];
    const c = build([domain()], checks);

    expect(c.delegationChecked()).toBe(true);
    expect(c.caaChecked()).toBe(true);
    expect(c.delegations()[0].chip?.colour).toBe('green');
    expect(c.delegations()[0].found).toBe('k7f2q.edgedns.cloud.');
    // Not green: the authority is named and no account is, so every account there may issue for
    // this name — including this service's. Not amber either: hardening, not a fault (round 2).
    expect(c.caa()[0].chip?.colour).toBe('default');
    expect(c.caa()[0].chip?.label).toBe('no account limit');
    expect(c.caa()[0].found).toBe('letsencrypt.org');
  });

  it('reads a domain with no CAA published as not done rather than as nothing to do', () => {
    const c = build([domain()], [
      {
        domainId: 'd-1',
        name: 'shop.example.com',
        challengeName: '_acme-challenge.shop.example.com',
        aliasId: 'a-1',
        delegation: { name: '_acme-challenge.shop.example.com', status: 'correct' },
        caa: { name: 'example.com', status: 'not-published' },
      },
    ]);
    // Never green ("nothing to do"), and never red either: it is optional hardening, and red is
    // kept for what stops a certificate (review round 2).
    expect(c.caa()[0].chip?.colour).not.toBe('green');
    expect(c.caa()[0].chip?.colour).not.toBe('red');
    // No rdata to print: the Found pill carries the chip's word and there is no value for its tooltip.
    expect(c.caa()[0].found).toBe('');
  });

  it('reports each table as checked on its own, so one button does not label the other', () => {
    // The two buttons are two requests. A delegation-only answer leaves every CAA row without a
    // chip, and a panel-wide "have we checked" flag would have put "Check again" on a table nobody
    // had checked yet.
    const c = build([domain()], [
      {
        domainId: 'd-1',
        name: 'shop.example.com',
        challengeName: '_acme-challenge.shop.example.com',
        aliasId: 'a-1',
        delegation: { name: '_acme-challenge.shop.example.com', status: 'correct' },
        caa: { name: 'example.com', status: 'not-checked' },
      },
    ]);
    expect(c.delegationChecked()).toBe(true);
    expect(c.caaChecked()).toBe(false);
  });

  it('shows no CAA table where the deployment configured no issuer', () => {
    // There is then nothing to authorise, and a table telling somebody to publish a record naming
    // no authority would be worse than no table.
    const c = build([domain({ expectedCaa: null, caaName: '' })]);
    expect(c.caa().length).toBe(0);
    expect(c.delegations().length).toBe(1);
  });

  it('prints no delegation row for a domain whose alias has gone missing', () => {
    // An empty cnameTarget is our fault, not the customer's, and "publish a CNAME to nothing" is
    // an instruction nobody can follow.
    const c = build([domain({ cnameTarget: '' })]);
    expect(c.delegations().length).toBe(0);
  });

  it('puts the records that need somebody first once a check has answered, and only then', () => {
    const ok = domain({ id: 'd-1', name: 'a.example.com', challengeName: '_acme-challenge.a.example.com' });
    const wrong = domain({ id: 'd-2', name: 'b.example.com', challengeName: '_acme-challenge.b.example.com' });
    const missing = domain({ id: 'd-3', name: 'c.example.com', challengeName: '_acme-challenge.c.example.com' });
    const check = (d: Domain, status: string): DomainCheck =>
      ({ domainId: d.id, name: d.name, challengeName: d.challengeName, aliasId: 'a-1',
        delegation: { name: d.challengeName, status } }) as DomainCheck;
    const order = (checks: DomainCheck[] | null) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [DnsRecordsPanelComponent] });
      const fixture = TestBed.createComponent(DnsRecordsPanelComponent);
      fixture.componentRef.setInput('domains', [ok, wrong, missing]);
      fixture.componentRef.setInput('checks', checks);
      fixture.detectChanges();
      return Array.from(fixture.nativeElement.querySelectorAll('.kit-data-row[data-record]') as NodeListOf<HTMLElement>)
        .map((tr) => tr.dataset['record'])
        .filter((n) => n?.startsWith('_acme'));
    };
    // Before a check: the domains' own order.
    expect(order(null)).toEqual(['_acme-challenge.a.example.com', '_acme-challenge.b.example.com', '_acme-challenge.c.example.com']);
    // After: wrong, then not configured, then the healthy one.
    expect(order([check(ok, 'correct'), check(wrong, 'incorrect'), check(missing, 'missing')])).toEqual([
      '_acme-challenge.b.example.com', '_acme-challenge.c.example.com', '_acme-challenge.a.example.com',
    ]);
  });

  it('puts the record of a waiting domain first even before a check, as the domain table does', () => {
    const seen = '2026-01-02T00:00:00Z';
    const ok = domain({ id: 'd-1', name: 'a.example.com', challengeName: '_acme-challenge.a.example.com', lastCheckedAt: seen, lastSuccessAt: seen });
    const waiting = domain({ id: 'd-2', name: 'b.example.com', challengeName: '_acme-challenge.b.example.com' });
    const c = build([ok, waiting]);
    const t = (c as unknown as { tables: () => { kind: string; rows: { name: string }[] }[] }).tables();
    expect(t.find((x) => x.kind === 'delegation')!.rows.map((r) => r.name)).toEqual(['_acme-challenge.b.example.com', '_acme-challenge.a.example.com']);
  });

  it('marks the account-URL placeholder in the value and offers the way to the real one', () => {
    TestBed.configureTestingModule({ imports: [DnsRecordsPanelComponent] });
    const fixture = TestBed.createComponent(DnsRecordsPanelComponent);
    fixture.componentRef.setInput('domains', [domain()]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    // CAA is marked optional beside its heading.
    expect(Array.from(el.querySelectorAll('h3 .kit-pill')).map((p) => p.textContent?.trim())).toContain('optional');
    const caaRow = el.querySelector('.kit-data-row[data-record="example.com"]')!;
    const marks = caaRow.querySelectorAll('mark.acme-ph');
    expect(marks.length).toBe(2);
    expect(marks[0].textContent).toBe('YOUR-ACME-ACCOUNT-URL');
    // The copied value is still the whole value, placeholder included.
    expect(caaRow.querySelector('.acme-values .acme-wrap')!.textContent).toBe('0 issue "letsencrypt.org; accounturi=YOUR-ACME-ACCOUNT-URL"');
    // The delegation target has no placeholder and no pill.
    expect(el.querySelector('.kit-data-row[data-record^="_acme"] button.kit-pill')).toBeNull();

    // How to find the URL lives in the CAA help, not in a box on the page; the pill opens that help.
    expect(el.querySelector('details.accounturi')).toBeNull();
    const caaPops = Array.from(el.querySelectorAll('.kit-help-pop')).filter((p) => p.textContent?.includes('acme.json'));
    expect(caaPops.length).toBe(1);
    const show = vi.spyOn(HelpHintComponent.prototype, 'show');
    // One pill per row, however many values carry the token.
    expect(caaRow.querySelectorAll('button.kit-pill.warn').length).toBe(1);
    const pill = caaRow.querySelector('button.kit-pill.warn') as HTMLButtonElement;
    pill.click();
    expect(show).toHaveBeenCalledTimes(1);
    // Anchored to the pill that was pressed, not to the table's "?" a screen away.
    expect(show).toHaveBeenCalledWith(pill);
  });

  it('focuses the record row it was sent to', async () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ imports: [DnsRecordsPanelComponent] });
    const fixture = TestBed.createComponent(DnsRecordsPanelComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.componentRef.setInput('domains', [domain()]);
    fixture.componentRef.setInput('focus', { name: '_acme-challenge.shop.example.com' });
    fixture.detectChanges();
    await fixture.whenStable();
    vi.runAllTimers();
    const row = fixture.nativeElement.querySelector('.kit-data-row[data-record="_acme-challenge.shop.example.com"]');
    expect(row.classList).toContain('acme-flash');
    expect(document.activeElement).toBe(row);
    fixture.nativeElement.remove();
    vi.useRealTimers();
  });
});
