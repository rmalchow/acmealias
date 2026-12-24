import { ChangeDetectionStrategy, Component, DestroyRef, Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { Icon } from '@pico/pico-uikit';

/** How long a notice stays, in ms. */
export const NOTICE_MS = 5000;

/**
 * The one success notice, shown as a toast: gone after 5 s, on the next navigation, and when the next
 * action starts (`clear`). `carry` hands a notice over to the screen a navigation opens. Errors are not
 * notices: they stay next to what failed. The idp's Notices, unchanged in behaviour.
 */
@Injectable({ providedIn: 'root' })
export class Notices {
  readonly message = signal<string | null>(null);
  private carried = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    inject(Router, { optional: true })
      ?.events.pipe(filter((e) => e instanceof NavigationEnd))
      .subscribe(() => {
        if (this.carried) this.carried = false;
        else this.clear();
      });
  }

  /** Shows a notice now. */
  say(message: string): void {
    this.carried = false;
    this.show(message);
  }

  /** Shows a notice that survives exactly the next navigation. */
  carry(message: string): void {
    this.carried = true;
    this.show(message);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.carried = false;
    this.message.set(null);
  }

  private show(message: string): void {
    clearTimeout(this.timer);
    this.message.set(message);
    this.timer = setTimeout(() => {
      this.carried = false;
      this.message.set(null);
    }, NOTICE_MS);
  }
}

/** <app-toasts />: where the notice appears, once per console, in the shell. A polite live region. */
@Component({
  selector: 'app-toasts',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="kit-toasts" role="status" aria-live="polite">
      @if (notices.message(); as m) {
        <div class="kit-toast"><kit-icon name="circle-check" /> <span>{{ m }}</span></div>
      }
    </div>
  `,
})
export class Toasts {
  protected readonly notices = inject(Notices);
}
