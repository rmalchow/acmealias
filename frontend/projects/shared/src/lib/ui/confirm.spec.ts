import { TestBed } from '@angular/core/testing';
import { confirm } from './confirm';
import { Dialogs } from './dialog';
import { provideLocale } from '../i18n/i18n';
import { KIT_MESSAGES } from '../i18n/messages.generated';

/**
 * The confirmation prompt, driven the way a person drives it. The old ng-zorro one once shipped
 * with an OK button that neither closed nor resolved, so every delete in the console silently did
 * nothing; the assertion here is that each path SETTLES, and with the right answer.
 */
describe('confirm', () => {
  beforeAll(() => void provideLocale(KIT_MESSAGES));
  const ask = () =>
    confirm(TestBed.inject(Dialogs), { title: 'Delete domain?', message: 'example.org stops resolving.', okText: 'Delete', danger: true });
  const button = (sel: string) => document.querySelector<HTMLButtonElement>(`dialog.kit-dialog ${sel}`)!;

  it('names the act and states the consequence', async () => {
    const answer = ask();
    expect(button('.ok').textContent?.trim()).toBe('Delete');
    expect(document.querySelector('dialog.kit-dialog .kit-confirm-message')?.textContent).toBe('example.org stops resolving.');
    button('.cancel').click();
    await answer;
  });

  it('resolves true when the act is confirmed', async () => {
    const answer = ask();
    button('.ok').click();
    await expect(answer).resolves.toBe(true);
  });

  it('resolves false when it is cancelled', async () => {
    const answer = ask();
    button('.cancel').click();
    await expect(answer).resolves.toBe(false);
  });

  it('resolves false on Escape', async () => {
    const answer = ask();
    document.querySelector('dialog.kit-dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
    await expect(answer).resolves.toBe(false);
  });
});
