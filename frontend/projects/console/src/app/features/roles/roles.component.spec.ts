import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApiService, SessionService } from '@picoalias/shared';
import { RolesComponent } from './roles.component';
import { Member, Role } from './roles.models';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@picoalias/shared';
import { CONSOLE_MESSAGES } from '../../messages';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

const BASE = '/api/v1/accounts/00000000-0000-7000-8000-0000000000a1';
const ROLES: Role[] = [
  { id: 'admin', name: 'ADMIN', description: '', unrestricted: true, grants: [] },
  { id: 'ro', name: 'READ_ONLY', description: '', unrestricted: false, grants: [] },
];
const MEMBERS: Member[] = [
  { id: 'm-owner', userId: 'u1', subject: 'owner', displayName: 'Owner', roleId: 'admin', owner: true } as Member,
  { id: 'm-me', userId: 'u2', subject: 'me', displayName: 'Me', roleId: 'admin' } as Member,
  { id: 'm-kim', userId: 'u3', subject: 'kim', displayName: 'Kim', roleId: 'ro' } as Member,
];
const settle = () => new Promise((r) => setTimeout(r));

describe('RolesComponent members', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RolesComponent],
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(ApiService).setAccount('00000000-0000-7000-8000-0000000000a1');
    TestBed.inject(SessionService).me.set({ subject: 'me', roles: ['ADMIN'], permissions: [] } as never);
  });

  async function render() {
    const fixture = TestBed.createComponent(RolesComponent);
    fixture.componentRef.setInput('part', 'people');
    fixture.detectChanges();
    http.expectOne(`${BASE}/roles`).flush(ROLES);
    http.expectOne(`${BASE}/members`).flush(MEMBERS);
    http.expectOne(`${BASE}/invitations`).flush([]);
    await settle();
    fixture.detectChanges();
    return fixture;
  }

  const row = (el: HTMLElement, name: string) =>
    [...el.querySelectorAll<HTMLElement>('.kit-data-row')].find((r) => r.textContent!.includes(name))!;

  it('shows roles as text, with an editor only on rows that may change', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('select[name^="assign-"]').length).toBe(0);
    expect(row(el, 'Kim').querySelector('[aria-label="Change role of Kim"]')).not.toBeNull();
    // The owner's row and the reader's own carry a reason instead of a pencil.
    expect(row(el, 'Owner').querySelector('[aria-label^="Change role"]')).toBeNull();
    expect(row(el, 'Me').querySelector('[aria-label^="Change role"]')).toBeNull();
    expect(row(el, 'Me').querySelector('.acme-lock')!.getAttribute('aria-label')).toContain('another administrator');
  });

  it('changes a role only on Save, and shows a refusal in the row', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    row(el, 'Kim').querySelector<HTMLButtonElement>('[aria-label="Change role of Kim"]')!.click();
    fixture.detectChanges();
    const select = row(el, 'Kim').querySelector<HTMLSelectElement>('select')!;
    select.value = select.options[1].value; // Admin
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http.expectNone(`${BASE}/members/m-kim/role`);

    [...row(el, 'Kim').querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Save')!.click();
    const put = http.expectOne(`${BASE}/members/m-kim/role`);
    expect(put.request.body).toEqual({ roleId: 'admin' });
    put.flush({ error: 'refused' }, { status: 409, statusText: 'Conflict' });
    await settle();
    fixture.detectChanges();
    expect(row(el, 'Kim').querySelector('.acme-row-error')).not.toBeNull();
  });

  it('labels the invite field', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('input[name="inviteEmail"]')!;
    expect(el.querySelector(`label[for="${input.id}"]`)?.textContent?.trim()).toBe('Email');
  });

  it('marks an area a role holds nothing in, so a stacked row can drop it', async () => {
    const fixture = TestBed.createComponent(RolesComponent);
    fixture.componentRef.setInput('part', 'roles');
    fixture.detectChanges();
    for (const r of http.match(`${BASE}/roles`)) r.flush(ROLES);
    for (const r of http.match(`${BASE}/members`)) r.flush(MEMBERS);
    for (const r of http.match(`${BASE}/invitations`)) r.flush([]);
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const cells = [...el.querySelectorAll<HTMLElement>('.kit-data-row .kit-data-cell.acme-cell')];
    expect(cells.length).toBeGreaterThan(0);
    // READ_ONLY here holds no grants at all: every area cell is marked, and says so with a dash.
    expect(cells.every((c) => c.classList.contains('acme-none') && c.textContent!.includes('—'))).toBe(true);
  });

  it('Cancel closes the editor without a request', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    row(el, 'Kim').querySelector<HTMLButtonElement>('[aria-label="Change role of Kim"]')!.click();
    fixture.detectChanges();
    [...row(el, 'Kim').querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Cancel')!.click();
    fixture.detectChanges();
    expect(row(el, 'Kim').querySelector('select')).toBeNull();
    http.verify();
  });
});
