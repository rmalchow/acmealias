import { TestBed } from '@angular/core/testing';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@acme/shared';
import { CONSOLE_MESSAGES } from '../../messages.generated';
import { ApiKeyRowLike, ApiKeyTable } from './api-key-table';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

function key(over: Partial<ApiKeyRowLike> = {}): ApiKeyRowLike {
  return {
    id: 'k-1',
    identifier: 'ak_1',
    note: 'deploy',
    lastUsedAt: null,
    expiresAt: null,
    disabledAt: null,
    active: true,
    networks: [],
    ...over,
  };
}

describe('ApiKeyTable', () => {
  it('says when a revoked key was revoked, not that it was never used', () => {
    const fixture = TestBed.createComponent(ApiKeyTable);
    fixture.componentRef.setInput('label', 'Project keys');
    fixture.componentRef.setInput('keys', [key(), key({ id: 'k-2', identifier: 'ak_2', active: false, disabledAt: '2026-12-09T10:00:00Z' })]);
    fixture.detectChanges();
    const rows = Array.from(fixture.nativeElement.querySelectorAll('.kit-data-row') as NodeListOf<HTMLElement>);
    expect(rows[0].textContent).toContain('Never used');
    expect(rows[1].textContent).toContain('Dec 9');
    expect(rows[1].textContent).not.toContain('Never used');
  });
});
