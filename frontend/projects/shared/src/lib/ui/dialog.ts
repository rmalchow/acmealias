import {
  ApplicationRef, ComponentRef, EnvironmentInjector, Injectable, InjectionToken, Injector, Type, createComponent, inject,
} from '@angular/core';
import { Icon } from '@pico/pico-uikit';
import { t } from '../i18n/i18n';

/** What the opener hands the dialog's component: `inject(DIALOG_DATA)`. */
export const DIALOG_DATA = new InjectionToken<unknown>('DIALOG_DATA');

export interface DialogOptions<D = unknown> {
  /** The title bar's text, also the dialog's accessible name. */
  title: string;
  data?: D;
  /** A CSS width; the dialog never exceeds the viewport less a margin. Default 32rem. */
  width?: string;
  /**
   * Whether Escape, a click on the backdrop and the × close it (with no result). False for a dialog
   * there is nothing to go back from, such as "your session has expired".
   */
  dismissible?: boolean;
}

/**
 * The handle on an open dialog, for the opener and (through injection) for the component inside it.
 * `closed` settles exactly once, with the result passed to `close`, or `undefined` when the dialog
 * was dismissed.
 */
export class DialogRef<R = unknown> {
  readonly closed: Promise<R | undefined>;
  private settle!: (r: R | undefined) => void;
  /** @internal set by Dialogs */
  teardown: () => void = () => undefined;
  private done = false;

  constructor() {
    this.closed = new Promise((resolve) => (this.settle = resolve));
  }

  close(result?: R): void {
    if (this.done) return;
    this.done = true;
    this.teardown();
    this.settle(result);
  }
}

let seq = 0;
let open = 0;

/**
 * Opens a component in a native modal `<dialog>` (redesign-ui-idp-kit, design D3). The call shape
 * mirrors `NzModalService.create`:
 *
 *     dialogs.open<NodeCreateModalComponent, NodeCreateData, Node>(NodeCreateModalComponent,
 *       { title: 'Add node', data, width: '30rem' }).closed.then((node) => …);
 *
 * `showModal()` puts the dialog in the top layer and makes the page behind it inert. The page does not
 * scroll while a dialog is open, dialogs stack in the order they were opened, and on close the focus
 * goes back to whatever had it before (admin-console: "Focus returns after a dialog") — or, when that
 * is gone, to the nearest place still there (see returnFocus).
 *
 * The component renders the body and, if it has buttons, a `<footer class="kit-dialog-foot">`. The ×
 * comes after the body in the DOM, so the browser's initial focus lands on the first field and not on
 * the close button; it is drawn in the title bar's corner.
 */
@Injectable({ providedIn: 'root' })
export class Dialogs {
  private readonly app = inject(ApplicationRef);
  private readonly env = inject(EnvironmentInjector);
  private readonly injector = inject(Injector);

  open<C, D = unknown, R = unknown>(component: Type<C>, options: DialogOptions<D>): DialogRef<R> {
    const ref = new DialogRef<R>();
    const dismissible = options.dismissible ?? true;
    const before = document.activeElement as HTMLElement | null;
    const trail = ancestorsOf(before);
    const id = `kit-dialog-${++seq}`;

    const dialog = document.createElement('dialog');
    dialog.className = 'kit-dialog';
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    dialog.style.width = options.width ?? '32rem';

    const head = document.createElement('header');
    head.className = 'kit-dialog-head';
    const h = document.createElement('h2');
    h.id = `${id}-title`;
    h.textContent = options.title;
    head.append(h);

    const body = document.createElement('div');
    body.className = 'kit-dialog-body';

    const injector = Injector.create({
      providers: [
        { provide: DialogRef, useValue: ref },
        { provide: DIALOG_DATA, useValue: options.data },
      ],
      parent: this.injector,
    });
    const content: ComponentRef<C> = createComponent(component, { environmentInjector: this.env, elementInjector: injector });
    this.app.attachView(content.hostView);
    body.append(content.location.nativeElement);
    dialog.append(head, body);

    let x: ComponentRef<Icon> | null = null;
    if (dismissible) {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'kit-btn icon kit-dialog-x';
      close.setAttribute('aria-label', t('common.close'));
      x = createComponent(Icon, { environmentInjector: this.env });
      x.setInput('name', 'x');
      this.app.attachView(x.hostView);
      close.append(x.location.nativeElement);
      close.addEventListener('click', () => ref.close());
      dialog.append(close);
    }

    // Escape fires `cancel`. A dismissible dialog closes with no result; the others ignore it.
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (dismissible) ref.close();
    });
    // A browser may close a modal on a repeated Escape even when `cancel` was prevented: reopen it.
    dialog.addEventListener('close', () => {
      if (!closing && !dismissible) show(dialog);
      else if (!closing) ref.close();
    });
    // A click on the backdrop lands on the <dialog> itself, outside its content box.
    dialog.addEventListener('mousedown', (e) => {
      if (dismissible && e.target === dialog) {
        const r = dialog.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (!inside) ref.close();
      }
    });

    let closing = false;
    ref.teardown = () => {
      closing = true;
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      this.app.detachView(content.hostView);
      content.destroy();
      if (x) {
        this.app.detachView(x.hostView);
        x.destroy();
      }
      dialog.remove();
      if (--open === 0) document.documentElement.style.removeProperty('overflow');
      returnFocus(before, trail);
    };

    document.body.append(dialog);
    if (open++ === 0) document.documentElement.style.overflow = 'hidden';
    content.changeDetectorRef.detectChanges();
    show(dialog);
    return ref;
  }
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** How long after a close a removal of the opener still moves the focus on (a delete's round trip). */
const WATCH_MS = 15000;

/**
 * Gives the focus back to the dialog's opener. A destructive act removes the opener — the row's
 * delete button goes with the row, usually only once the request returns, after the dialog is gone —
 * and the focus would drop to <body>, sending a keyboard user back to the top of the page. So while
 * the opener still has the focus, a removal moves it on: to the `[data-focus-fallback]` or the first
 * focusable element of the opener's nearest ancestor still in the page (the next row, the list's
 * add button), else to the page's <main>.
 */
export function returnFocus(opener: HTMLElement | null, ancestors: HTMLElement[] = ancestorsOf(opener)): void {
  if (!opener) return;
  if (opener.isConnected) {
    opener.focus();
    if (typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      if (opener.isConnected) return;
      stop();
      const active = document.activeElement;
      if (!active || active === document.body) fallback(ancestors);
    });
    const timer = setTimeout(() => stop(), WATCH_MS);
    const stop = () => {
      obs.disconnect();
      clearTimeout(timer);
      opener.removeEventListener('focusout', moved);
    };
    // The focus leaving the opener for somewhere else ends the watch; a removal fires no focusout in
    // every browser, and where it does relatedTarget is null.
    const moved = (e: FocusEvent) => e.relatedTarget && stop();
    opener.addEventListener('focusout', moved);
    obs.observe(document.body, { childList: true, subtree: true });
  } else {
    fallback(ancestors);
  }
}

/** The element's ancestors, nearest first; taken when a dialog opens, before a removal cuts the chain. */
export function ancestorsOf(el: Element | null): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let a = el?.parentElement; a; a = a.parentElement) out.push(a);
  return out;
}

function fallback(ancestors: HTMLElement[]): void {
  for (const el of ancestors) {
    if (!el.isConnected || el === document.body || el === document.documentElement) continue;
    const target =
      el.querySelector<HTMLElement>('[data-focus-fallback]') ??
      [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].find((c) => !c.closest('[hidden], [inert], dialog'));
    if (target) {
      if (!target.matches(FOCUSABLE) && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus();
      return;
    }
  }
  const main = document.querySelector<HTMLElement>('main');
  if (main) {
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus();
  }
}

/** showModal where the browser has it (jsdom does not), else just the open attribute. */
function show(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === 'function') {
    try {
      dialog.showModal();
      return;
    } catch {
      // not connected, or already open
    }
  }
  dialog.setAttribute('open', '');
}
