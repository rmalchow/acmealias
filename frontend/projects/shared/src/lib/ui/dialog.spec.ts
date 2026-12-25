import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef, Dialogs } from './dialog';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="said">{{ data.name }}</p><input class="first" /><button class="done" (click)="ref.close('saved')">{{ data.action }}</button>`,
})
class Content {
  readonly data = inject(DIALOG_DATA) as { name: string; action?: string };
  readonly ref = inject(DialogRef<string>);
}

describe('Dialogs', () => {
  let opener: HTMLButtonElement;
  beforeEach(() => {
    opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
  });
  afterEach(() => opener.remove());

  const dialog = () => document.querySelector<HTMLDialogElement>('dialog.kit-dialog');

  it('renders the title and the data, and settles with the result its component closes with', async () => {
    const ref = TestBed.inject(Dialogs).open<Content, { name: string }, string>(Content, { title: 'Add node', data: { name: 'edge-1' } });
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Add node');
    expect(dialog()?.getAttribute('aria-labelledby')).toBe(dialog()?.querySelector('h2')?.id);
    expect(dialog()?.querySelector('.said')?.textContent).toBe('edge-1');
    expect(document.documentElement.style.overflow).toBe('hidden');
    dialog()!.querySelector<HTMLButtonElement>('.done')!.click();
    await expect(ref.closed).resolves.toBe('saved');
    expect(dialog()).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('gives the focus back to what had it before', async () => {
    const ref = TestBed.inject(Dialogs).open(Content, { title: 'T', data: { name: '' } });
    dialog()!.querySelector<HTMLInputElement>('.first')!.focus();
    ref.close();
    await ref.closed;
    expect(document.activeElement).toBe(opener);
  });

  it('closes with no result on Escape or the ×, when dismissible', async () => {
    const dialogs = TestBed.inject(Dialogs);
    const a = dialogs.open(Content, { title: 'T', data: { name: '' } });
    dialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
    await expect(a.closed).resolves.toBeUndefined();

    const b = dialogs.open(Content, { title: 'T', data: { name: '' } });
    dialog()!.querySelector<HTMLButtonElement>('.kit-dialog-x')!.click();
    await expect(b.closed).resolves.toBeUndefined();
  });

  it('ignores Escape and has no × when not dismissible', async () => {
    const ref = TestBed.inject(Dialogs).open(Content, { title: 'Session expired', data: { name: '' }, dismissible: false });
    const cancel = new Event('cancel', { cancelable: true });
    dialog()!.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('.kit-dialog-x')).toBeNull();
    ref.close();
    await ref.closed;
  });

  describe('when the opener is gone', () => {
    let page: HTMLElement;
    beforeEach(() => {
      page = document.createElement('main');
      page.innerHTML = `
        <section><button class="acme-add">Add</button>
          <table><tbody>
            <tr class="a"><td><a href="/a">a</a></td><td><button class="del-a">Delete</button></td></tr>
            <tr class="b"><td><a href="/b" class="link-b">b</a></td><td><button class="del-b">Delete</button></td></tr>
          </tbody></table>
        </section>`;
      document.body.append(page);
    });
    afterEach(() => page.remove());
    const flush = () => new Promise((r) => setTimeout(r));

    it('moves the focus to the next thing in the nearest ancestor still there', async () => {
      const del = page.querySelector<HTMLButtonElement>('.del-a')!;
      del.focus();
      const ref = TestBed.inject(Dialogs).open(Content, { title: 'Delete a?', data: { name: '' } });
      ref.close();
      await ref.closed;
      expect(document.activeElement).toBe(del);
      page.querySelector('tr.a')!.remove(); // the request returned, the row goes
      await flush();
      expect(document.activeElement).toBe(page.querySelector('.link-b'));
    });

    it('prefers a [data-focus-fallback], and ends at <main> when nothing else is left', async () => {
      page.querySelector('.acme-add')!.setAttribute('data-focus-fallback', '');
      const del = page.querySelector<HTMLButtonElement>('.del-b')!;
      del.focus();
      const a = TestBed.inject(Dialogs).open(Content, { title: 'T', data: { name: '' } });
      page.querySelector('tbody')!.remove(); // gone before the dialog closes
      a.close();
      await a.closed;
      expect(document.activeElement).toBe(page.querySelector('.acme-add'));

      const add = page.querySelector<HTMLButtonElement>('.acme-add')!;
      const b = TestBed.inject(Dialogs).open(Content, { title: 'T', data: { name: '' } });
      page.querySelector('section')!.remove();
      b.close();
      await b.closed;
      expect(document.activeElement).toBe(page);
      expect(page.getAttribute('tabindex')).toBe('-1');
      expect(add.isConnected).toBe(false);
    });
  });
});
