import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService, type Crumb, InstanceTheme, accentOn, PageHeaderComponent, SessionService, TranslatePipe, apiErrorMessage, t } from '@acme/shared';
import { ColorPicker, Icon, ImageField, Notice, TopBar, type ThemeBrand } from '@pico/pico-uikit';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ACCENT = /^#[0-9a-f]{6}$/i;
/** The two text fields. An empty one means the factory default. */
interface Draft {
  wordmark: string;
  accent: string;
}

/**
 * The instance theme (logo, wordmark, accent colour), as the staff console sets it for everyone on the instance. Modelled on
 * picoidp's theme editor: each row is a label and its control, the controls are the same in display and in edit, and a
 * preview shows the top bar and a card the way they will look. Only a staff administrator can change it; every member of
 * staff can read it. Save sends only what changed.
 */
@Component({
  selector: 'app-theme',
  imports: [ColorPicker, Icon, ImageField, Notice, PageHeaderComponent, TopBar, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header [crumbs]="crumbs()" [title]="'admin.nav.theme' | t" />
    <section class="kit-card" [attr.aria-busy]="busy() || null">
      <div class="kit-card-head">
        <div class="kit-bar-start"><h2>{{ 'admin.instance_theme.title' | t }}</h2></div>
        <div class="kit-bar-end kit-form-actions">
          @if (editing()) {
            @if (dirty()) { <span class="kit-unsaved">{{ 'admin.instance_theme.unsaved' | t }}</span> }
            <button type="button" class="kit-btn ghost" [disabled]="busy()" (click)="cancel()">{{ 'common.cancel' | t }}</button>
            <button type="button" class="kit-btn primary" [disabled]="busy() || !dirty() || !valid()" (click)="save()">{{ 'admin.instance_theme.save' | t }}</button>
          } @else if (canEdit() && state()) {
            <button type="button" class="kit-btn" (click)="startEdit()"><kit-icon name="edit" /> {{ 'admin.instance_theme.edit' | t }}</button>
          }
        </div>
      </div>
      <div class="kit-card-body-padded">
        @if (!canEdit()) { <p class="kit-field-hint">{{ 'admin.instance_theme.read_only' | t }}</p> }
        @if (error(); as e) { <kit-notice tone="bad">{{ e }}</kit-notice> }
        @if (notice(); as n) { <kit-notice tone="ok">{{ n }}</kit-notice> }
        @if (state(); as s) {
          <div class="theme-rows">
            <div class="theme-row">
              <div class="theme-label"><label class="kit-label" for="theme-wordmark">{{ 'admin.instance_theme.wordmark' | t }}</label></div>
              <div class="theme-value">
                <input id="theme-wordmark" type="text" maxlength="60" [disabled]="!editing()" [placeholder]="s.factory.wordmark"
                  [value]="fields().wordmark" (input)="patch('wordmark', value($event))" />
                @if (!editing() && !s.own.wordmark) { <em class="theme-inherit">{{ 'admin.instance_theme.default_hint' | t: { value: s.factory.wordmark } }}</em> }
              </div>
            </div>

            <div class="theme-row">
              <div class="theme-label"><span class="kit-label">{{ 'admin.instance_theme.accent' | t }}</span></div>
              <div class="theme-value">
                <kit-color-picker [value]="shown()?.accent ?? s.accent" (valueChange)="patch('accent', $event)" label=""
                  [pickerLabel]="'admin.instance_theme.accent_picker' | t" [invalidText]="'admin.instance_theme.accent_invalid' | t" [disabled]="!editing()" />
                @if (!editing() && !s.own.accent) { <em class="theme-inherit">{{ 'admin.instance_theme.default_hint' | t: { value: s.factory.accent } }}</em> }
              </div>
            </div>

            <div class="theme-row">
              <div class="theme-label"><span class="kit-label">{{ 'admin.instance_theme.logo' | t }}</span></div>
              <div class="theme-value">
                <kit-image class="theme-picture" [class.is-editing]="editing()" [src]="logoSrc()" [alt]="'admin.instance_theme.logo' | t"
                  [emptyText]="'admin.instance_theme.logo_empty' | t" [editing]="editing()" [(file)]="logoFile" accept="image/png,image/jpeg,image/webp"
                  [maxSize]="maxLogoBytes" [label]="'admin.instance_theme.logo_drop' | t" [dropLabel]="'admin.instance_theme.logo_drop_active' | t"
                  [hint]="'admin.instance_theme.logo_hint' | t" [removePictureLabel]="'admin.instance_theme.logo_remove' | t"
                  (removed)="removeLogo.set(true)" [rejectedText]="rejectedText" />
                @if (editing() && s.logo && !logoFile() && !removeLogo()) {
                  <button type="button" class="kit-btn ghost" (click)="removeLogo.set(true)">{{ 'admin.instance_theme.logo_remove' | t }}</button>
                }
                @if (removeLogo()) { <p class="kit-field-hint">{{ 'admin.instance_theme.logo_removed' | t }}</p> }
              </div>
            </div>

            <div class="theme-row">
              <div class="theme-label"><span class="kit-label" id="theme-preview-label">{{ 'admin.instance_theme.preview' | t }}</span></div>
              <div class="theme-value">
                <div class="kit-seg" role="radiogroup" aria-labelledby="theme-preview-label">
                  <button type="button" role="radio" [attr.aria-checked]="!previewDark()" [class.is-active]="!previewDark()" (click)="previewDark.set(false)">{{ 'admin.theme.light' | t }}</button>
                  <button type="button" role="radio" [attr.aria-checked]="previewDark()" [class.is-active]="previewDark()" (click)="previewDark.set(true)">{{ 'admin.theme.dark' | t }}</button>
                </div>
                <div class="theme-preview" [style.color-scheme]="previewDark() ? 'dark' : 'light'" [style.--accent]="shown()?.accent" [style.--accent-on]="previewOn()">
                  <kit-top-bar href="#" [name]="shown()?.wordmark ?? ''" [brand]="previewBrand()" [sub]="''"
                    [skipLabel]="'shared.shell.skip' | t" skipTarget="theme-preview-stage" />
                  <div class="theme-preview-stage" id="theme-preview-stage">
                    <div class="theme-preview-card">
                      <strong>{{ 'admin.instance_theme.preview_heading' | t }}</strong>
                      <span class="theme-preview-field" aria-hidden="true"></span>
                      <span class="theme-preview-button" aria-hidden="true">{{ 'admin.instance_theme.preview_button' | t }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        }
      </div>
    </section>
  `,
  styles: `
    .theme-rows { display: grid; }
    .theme-row { display: grid; grid-template-columns: minmax(8rem, 1fr) minmax(0, 3fr); gap: var(--space-4); align-items: start; padding-block: var(--space-3); border-top: 1px solid var(--color-border); }
    .theme-row:first-child { border-top: 0; }
    .theme-label { display: grid; gap: var(--space-1); }
    .theme-value { display: grid; gap: var(--space-2); justify-items: start; min-width: 0; }
    .theme-value > input { max-width: 100%; }
    .theme-picture { display: block; width: 100%; box-sizing: border-box; }
    .theme-picture.is-editing { border: 1px solid var(--color-border-strong); border-radius: var(--radius-m); overflow: hidden; }
    .theme-inherit { font-style: italic; color: var(--color-text-muted, inherit); font-size: 0.875rem; }
    @media (max-width: 40rem) { .theme-row { grid-template-columns: minmax(0, 1fr); } }
    .theme-preview { position: relative; overflow: hidden; width: 100%; max-width: 36rem; margin-top: var(--space-2); border-radius: var(--radius-m); border: 1px solid var(--color-border); background: Canvas; color: CanvasText; }
    .theme-preview-stage { min-height: 14rem; display: grid; place-items: center; padding: var(--space-4); }
    .theme-preview-card { display: grid; gap: var(--space-2); width: min(16rem, 100%); padding: var(--space-4); border-radius: var(--radius-m); background: color-mix(in srgb, CanvasText 6%, Canvas); box-shadow: 0 2px 10px rgb(0 0 0 / 0.15); }
    .theme-preview-field { height: 2rem; border-radius: var(--radius-s); border: 1px solid color-mix(in srgb, CanvasText 30%, Canvas); }
    .theme-preview-button { display: grid; place-items: center; height: 2rem; border-radius: var(--radius-s); background: var(--accent); color: var(--accent-on); font-weight: 600; }
  `,
})
export class ThemePage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly instance = inject(InstanceTheme);
  private readonly session = inject(SessionService);
  protected readonly state = this.instance.state;
  /** Only a staff administrator may change the theme: the same check that lets them in the console. */
  protected readonly canEdit = computed(() => this.session.me()?.staff === true);
  protected readonly maxLogoBytes = MAX_LOGO_BYTES;
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: t('admin.nav.theme') }]);
  protected readonly rejectedText = (r: { name: string; reason: 'type' | 'size' }) =>
    t('admin.instance_theme.logo_rejected', {
      name: r.name,
      reason: t(r.reason === 'size' ? 'admin.instance_theme.logo_too_large' : 'admin.instance_theme.logo_not_accepted'),
    });

  protected readonly editing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly draft = signal<Draft>({ wordmark: '', accent: '' });
  protected readonly logoFile = signal<File | null>(null);
  protected readonly removeLogo = signal(false);
  /** The logo picked in edit mode, as a temporary address for the preview until Save or Cancel. */
  private readonly pickedUrl = signal<string | null>(null);

  /** The fields as the instance sets them: an own value, or empty where the factory default applies. */
  private readonly saved = computed<Draft>(() => {
    const s = this.state();
    return { wordmark: s?.own.wordmark ? s.wordmark : '', accent: s?.own.accent ? s.accent : '' };
  });
  /** The fields on screen: the draft in edit mode, the saved ones otherwise. */
  protected readonly fields = computed(() => (this.editing() ? this.draft() : this.saved()));
  /** The values in effect, for the preview: the factory default stands in for an empty field. */
  protected readonly shown = computed(() => {
    const s = this.state();
    if (!s) return null;
    if (!this.editing()) return { wordmark: s.wordmark, accent: s.accent };
    const d = this.draft();
    return { wordmark: d.wordmark || s.factory.wordmark, accent: d.accent || s.factory.accent };
  });
  /** The preview's mode: the kit's light or dark look, for the preview only. */
  protected readonly previewDark = signal(false);
  /** The preview's top bar: the values as they would be saved, and the logo picked or saved. */
  /** The text on the preview's accent fill, chosen the way the app chooses it. */
  protected readonly previewOn = computed(() => accentOn(this.shown()?.accent ?? ''));
  protected readonly previewBrand = computed<ThemeBrand>(() => ({
    wordmark: this.shown()?.wordmark ?? '',
    logo_url: this.logoSrc(),
    topbar: 'follow',
  }));
  protected readonly logoSrc = computed(() => this.pickedUrl() ?? (this.removeLogo() ? null : (this.state()?.logo?.url ?? null)));
  protected readonly dirty = computed(() => {
    const d = this.draft();
    const s = this.saved();
    return d.wordmark !== s.wordmark || d.accent !== s.accent || !!this.logoFile() || this.removeLogo();
  });
  protected readonly valid = computed(() => {
    const d = this.draft();
    return d.wordmark.length <= 60 && (d.accent === '' || ACCENT.test(d.accent));
  });

  constructor() {
    effect((onCleanup) => {
      const file = this.logoFile();
      if (!file) {
        this.pickedUrl.set(null);
        return;
      }
      const url = URL.createObjectURL(file);
      this.pickedUrl.set(url);
      onCleanup(() => URL.revokeObjectURL(url));
    });
  }

  ngOnInit(): void {
    this.instance.reload().catch((err) => this.error.set(apiErrorMessage(err)));
  }

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected patch(field: keyof Draft, v: string): void {
    this.draft.update((d) => ({ ...d, [field]: v }));
  }

  protected startEdit(): void {
    this.notice.set(null);
    this.error.set(null);
    this.draft.set({ ...this.saved() });
    this.logoFile.set(null);
    this.removeLogo.set(false);
    this.editing.set(true);
  }

  protected cancel(): void {
    this.logoFile.set(null);
    this.removeLogo.set(false);
    this.editing.set(false);
  }

  /** Sends the changed text fields, then the logo when one was picked or removed, then reads the theme again. */
  protected async save(): Promise<void> {
    const d = this.draft();
    const s = this.saved();
    const body: Partial<Draft> = {};
    if (d.wordmark !== s.wordmark) body.wordmark = d.wordmark;
    if (d.accent !== s.accent) body.accent = d.accent;
    const file = this.logoFile();
    this.busy.set(true);
    this.error.set(null);
    try {
      if (Object.keys(body).length) await firstValueFrom(this.api.rootPatch('/theme', body));
      if (file) await firstValueFrom(this.api.rootPut('/theme/logo', file));
      else if (this.removeLogo()) await firstValueFrom(this.api.rootDelete('/theme/logo'));
      await this.instance.reload();
      this.logoFile.set(null);
      this.removeLogo.set(false);
      this.editing.set(false);
      this.notice.set(t('admin.instance_theme.saved'));
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
