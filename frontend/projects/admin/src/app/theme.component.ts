import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ApiService, type Crumb, type InstanceBrand, InstanceTheme, accentVars, PageHeaderComponent, TranslatePipe, apiErrorMessage, t } from '@picoalias/shared';
import { ColorPicker, Icon, ImageField, Notice, TopBar, type ThemeBrand } from '@pico/pico-uikit';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ACCENT = /^#[0-9a-f]{6}$/i;
const MAX_WORDMARK = 64;

/** The appearance as `GET /api/admin/appearance` answers it (picogit's `look`). */
export interface Look {
  /** Empty when none is stored: the product's name applies. */
  wordmark: string;
  default_wordmark: string;
  accent: string;
  default_accent: string;
  logo: { url: string; width: number; height: number } | null;
  rev: number;
  brand: InstanceBrand;
}

/** The two text fields, as the form holds them. */
interface Draft {
  wordmark: string;
  accent: string;
}

/** One refused value of a PATCH, as picogit's error shape names it: `{ error: { code, message, fields: [{ name, code }] } }`. */
interface Refusal {
  status: number;
  code: string;
  message: string;
  fields: { name: string; code: string }[];
}

/**
 * The instance theme (logo, wordmark, accent colour), as the staff console sets it for everyone on the instance. The shape of
 * picogit's Appearance page: GET the look, edit it, PATCH only what changed with the `rev` it was read at, and on a conflict
 * take over what the reader has not changed. Only a staff administrator may change it: a staff member who is not one gets a
 * refusal to read it, and sees the read-only note. A preview shows the top bar and a card the way they will look.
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
          } @else if (look()) {
            <button type="button" class="kit-btn" (click)="startEdit()"><kit-icon name="edit" /> {{ 'admin.instance_theme.edit' | t }}</button>
          }
        </div>
      </div>
      <div class="kit-card-body-padded">
        @if (readOnly()) { <p class="kit-field-hint">{{ 'admin.instance_theme.read_only' | t }}</p> }
        @if (error(); as e) { <kit-notice tone="bad">{{ e }}</kit-notice> }
        @if (notice(); as n) { <kit-notice tone="ok">{{ n }}</kit-notice> }
        @if (conflict()) { <kit-notice tone="warn">{{ 'admin.instance_theme.conflict' | t }}</kit-notice> }
        @if (look(); as s) {
          <div class="acme-theme-rows">
            <div class="acme-theme-row">
              <div class="acme-theme-label"><label class="kit-label" for="theme-wordmark">{{ 'admin.instance_theme.wordmark' | t }}</label></div>
              <div class="acme-theme-value">
                <input id="theme-wordmark" type="text" [attr.maxlength]="MAX_WORDMARK" [disabled]="!editing()" [placeholder]="s.default_wordmark"
                  [value]="fields().wordmark" (input)="patch('wordmark', value($event))" [attr.aria-invalid]="refused()['wordmark'] ? 'true' : null" />
                @if (refused()['wordmark']; as e) { <p class="kit-field-error">{{ e }}</p> }
                @if (!editing() && !s.wordmark) { <em class="acme-theme-inherit">{{ 'admin.instance_theme.default_hint' | t: { value: s.default_wordmark } }}</em> }
              </div>
            </div>

            <div class="acme-theme-row">
              <div class="acme-theme-label"><span class="kit-label">{{ 'admin.instance_theme.accent' | t }}</span></div>
              <div class="acme-theme-value">
                <kit-color-picker [value]="shown()?.accent ?? s.accent" (valueChange)="patch('accent', $event)" label=""
                  [pickerLabel]="'admin.instance_theme.accent_picker' | t" [invalidText]="'admin.instance_theme.accent_invalid' | t" [disabled]="!editing()" />
                @if (accentCustomised() && !readOnly()) {
                  <button type="button" class="kit-btn ghost acme-accent-reset" (click)="resetAccent()">{{ 'admin.instance_theme.accent_reset' | t }}</button>
                }
                @if (refused()['accent']; as e) { <p class="kit-field-error">{{ e }}</p> }
              </div>
            </div>

            <div class="acme-theme-row">
              <div class="acme-theme-label"><span class="kit-label">{{ 'admin.instance_theme.logo' | t }}</span></div>
              <div class="acme-theme-value">
                <kit-image class="acme-theme-picture" [class.is-editing]="editing()" [src]="logoSrc()" [alt]="'admin.instance_theme.logo' | t"
                  [emptyText]="'admin.instance_theme.logo_empty' | t" [editing]="editing()" [(file)]="logoFile" accept="image/png,image/jpeg,image/webp"
                  [maxSize]="maxLogoBytes" [label]="'admin.instance_theme.logo_drop' | t" [dropLabel]="'admin.instance_theme.logo_drop_active' | t"
                  [hint]="'admin.instance_theme.logo_hint' | t" [removePictureLabel]="'admin.instance_theme.logo_remove' | t"
                  (removed)="removeLogo.set(true)" [rejectedText]="rejectedText" />
                @if (editing() && s.logo && !logoFile() && !removeLogo()) {
                  <button type="button" class="kit-btn ghost" (click)="removeLogo.set(true)">{{ 'admin.instance_theme.logo_remove' | t }}</button>
                }
                @if (removeLogo()) { <p class="kit-field-hint">{{ 'admin.instance_theme.logo_removed' | t }}</p> }
                @if (refused()['logo']; as e) { <p class="kit-field-error" role="alert">{{ e }}</p> }
              </div>
            </div>

            <div class="acme-theme-row">
              <div class="acme-theme-label"><span class="kit-label" id="theme-preview-label">{{ 'admin.instance_theme.preview' | t }}</span></div>
              <div class="acme-theme-value">
                <div class="kit-seg" role="radiogroup" aria-labelledby="theme-preview-label">
                  <button type="button" role="radio" [attr.aria-checked]="!previewDark()" [class.is-active]="!previewDark()" (click)="previewDark.set(false)">{{ 'admin.theme.light' | t }}</button>
                  <button type="button" role="radio" [attr.aria-checked]="previewDark()" [class.is-active]="previewDark()" (click)="previewDark.set(true)">{{ 'admin.theme.dark' | t }}</button>
                </div>
                <div class="acme-theme-preview" [style.color-scheme]="previewDark() ? 'dark' : 'light'" [style]="previewStyle()">
                  <kit-top-bar href="#" [name]="shown()?.wordmark ?? ''" [brand]="previewBrand()" [sub]="''"
                    [skipLabel]="'shared.shell.skip' | t" skipTarget="theme-preview-stage" />
                  <div class="acme-theme-preview-stage" id="theme-preview-stage">
                    <div class="acme-theme-preview-card">
                      <strong>{{ 'admin.instance_theme.preview_heading' | t }}</strong>
                      <span class="acme-theme-preview-field" aria-hidden="true"></span>
                      <span class="acme-theme-preview-button" aria-hidden="true">{{ 'admin.instance_theme.preview_button' | t }}</span>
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
  styleUrl: './theme.component.css',
})
export class ThemePage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly instance = inject(InstanceTheme);
  protected readonly maxLogoBytes = MAX_LOGO_BYTES;
  protected readonly MAX_WORDMARK = MAX_WORDMARK;
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: t('admin.nav.theme') }]);
  protected readonly rejectedText = (r: { name: string; reason: 'type' | 'size' }) =>
    t('admin.instance_theme.logo_rejected', {
      name: r.name,
      reason: t(r.reason === 'size' ? 'admin.instance_theme.logo_too_large' : 'admin.instance_theme.logo_not_accepted'),
    });

  /** The appearance as last read or saved. Null until it has been read, or when the reader may not read it. */
  protected readonly look = signal<Look | null>(null);
  /** The reader was refused the read: a staff member who is not an administrator. */
  protected readonly readOnly = signal(false);
  protected readonly editing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly conflict = signal(false);
  /** What was read when "Edit" was pressed, or after a conflict, as somebody else has left it. */
  private readonly before = signal<Look | null>(null);
  protected readonly draft = signal<Draft>({ wordmark: '', accent: '' });
  protected readonly logoFile = signal<File | null>(null);
  protected readonly removeLogo = signal(false);
  /** Refused values of the last save, by field name. */
  protected readonly refused = signal<Record<string, string>>({});
  /** The logo picked in edit mode, as a temporary address for the preview until Save or Cancel. */
  private readonly pickedUrl = signal<string | null>(null);

  /** The fields as the instance has them. */
  private readonly saved = computed<Draft>(() => {
    const s = this.look();
    return { wordmark: s?.wordmark ?? '', accent: s?.accent ?? '' };
  });
  /** The accent in effect differs from the instance default the server reports (`default_accent`): Reset is offered. */
  protected readonly accentCustomised = computed(() => {
    const s = this.look();
    const accent = this.shown()?.accent ?? '';
    return !!s && accent.toLowerCase() !== s.default_accent.toLowerCase();
  });
  /** The fields on screen: the draft in edit mode, the saved ones otherwise. */
  protected readonly fields = computed(() => (this.editing() ? this.draft() : this.saved()));
  /** The values in effect, for the preview: the default name stands in for an empty wordmark. */
  protected readonly shown = computed(() => {
    const s = this.look();
    if (!s) return null;
    if (!this.editing()) return { wordmark: s.brand.wordmark, accent: s.accent };
    const d = this.draft();
    return { wordmark: d.wordmark.trim() || s.default_wordmark, accent: d.accent };
  });
  /** The preview's mode: the kit's light or dark look, for the preview only. */
  protected readonly previewDark = signal(false);
  /** The accent's variables, as the whole app would set them for the values in the preview. */
  protected readonly previewStyle = computed(() => {
    const accent = this.shown()?.accent ?? '';
    const vars = ACCENT.test(accent) ? accentVars(accent) : {};
    return Object.entries(vars).map(([name, value]) => `${name}: ${value}`).join('; ');
  });
  protected readonly previewBrand = computed<ThemeBrand>(() => ({
    wordmark: this.shown()?.wordmark ?? '',
    logo_url: this.logoSrc(),
    topbar: 'follow',
  }));
  protected readonly logoSrc = computed(() => this.pickedUrl() ?? (this.removeLogo() ? null : (this.look()?.logo?.url ?? null)));
  /** The fields that differ from the saved look: the ones a save sends. */
  private readonly changed = computed<Partial<Draft>>(() => {
    const before = this.before();
    const d = this.draft();
    if (!before) return {};
    return {
      ...(d.wordmark.trim() !== before.wordmark && { wordmark: d.wordmark.trim() }),
      ...(d.accent !== before.accent && { accent: d.accent }),
    };
  });
  protected readonly dirty = computed(() => {
    const before = this.before();
    return Object.keys(this.changed()).length > 0 || !!this.logoFile() || (this.removeLogo() && !!before?.logo);
  });
  protected readonly valid = computed(() => {
    const d = this.draft();
    return d.wordmark.trim().length <= MAX_WORDMARK && ACCENT.test(d.accent);
  });

  constructor() {
    // The picked file's temporary address, for the preview only; a save sends the file's bytes.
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
    this.reload().catch(() => undefined);
  }

  /** Reads the look from the server; a staff member who may not read it sees the read-only note instead. */
  private async reload(): Promise<void> {
    try {
      const now = await firstValueFrom(this.api.rootGet<Look>('/appearance'));
      this.look.set(now);
      this.instance.set(now.brand);
      this.readOnly.set(false);
    } catch (err) {
      const r = refusal(err);
      if (r.status === 403) this.readOnly.set(true);
      else this.error.set(apiErrorMessage(err));
    }
  }

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected patch(field: keyof Draft, v: string): void {
    this.draft.update((d) => ({ ...d, [field]: v }));
  }

  /** Puts the instance default back as the accent. It does not save: from view mode it opens the edit, and Save sends it. */
  protected resetAccent(): void {
    const s = this.look();
    if (!s) return;
    if (!this.editing()) this.startEdit();
    this.patch('accent', s.default_accent);
  }

  protected startEdit(): void {
    const now = this.look();
    if (!now) return;
    this.notice.set(null);
    this.error.set(null);
    this.refused.set({});
    this.conflict.set(false);
    this.before.set(now);
    this.draft.set({ wordmark: now.wordmark, accent: now.accent });
    this.logoFile.set(null);
    this.removeLogo.set(false);
    this.editing.set(true);
  }

  protected cancel(): void {
    this.logoFile.set(null);
    this.removeLogo.set(false);
    this.refused.set({});
    this.conflict.set(false);
    this.editing.set(false);
  }

  /**
   * Sends what changed, with the rev the look was read at: wordmark and accent when they differ, the logo when one was picked
   * (as base64) or removed (null). Then the look is the answer's, and the top bars take its brand.
   */
  protected async save(): Promise<void> {
    if (this.busy() || !this.valid()) return;
    const before = this.before()!;
    const body: Record<string, unknown> = { rev: before.rev, ...this.changed() };
    const file = this.logoFile();
    if (file) body['logo'] = { data: await base64Of(file) };
    else if (this.removeLogo() && before.logo) body['logo'] = null;
    this.busy.set(true);
    this.error.set(null);
    this.refused.set({});
    try {
      const now = await firstValueFrom(this.api.rootPatch<Look>('/appearance', body));
      this.look.set(now);
      this.instance.set(now.brand);
      this.logoFile.set(null);
      this.removeLogo.set(false);
      this.conflict.set(false);
      this.editing.set(false);
      this.notice.set(t('admin.instance_theme.saved'));
    } catch (err) {
      const r = refusal(err);
      if (r.status === 409) await this.compare();
      else if (r.fields.length) this.refused.set(this.refusedText(r));
      else this.error.set(apiErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** The text of each refused field, in the words of the form. */
  private refusedText(r: Refusal): Record<string, string> {
    const out: Record<string, string> = {};
    for (const { name, code } of r.fields) {
      if (name === 'wordmark') out[name] = t(code === 'too_long' ? 'admin.instance_theme.wordmark_too_long' : 'admin.instance_theme.wordmark_format');
      else if (name === 'accent') out[name] = t('admin.instance_theme.accent_invalid');
      else if (name === 'logo') out[name] = t(LOGO_CODES[code] ?? 'admin.instance_theme.logo_not_accepted');
    }
    return out;
  }

  /**
   * Somebody else has saved since the look was read. It is read again; a field the reader has not changed takes the new value,
   * and a field the reader has changed keeps the reader's value. The reader saves again from there.
   */
  private async compare(): Promise<void> {
    try {
      const now = await firstValueFrom(this.api.rootGet<Look>('/appearance'));
      const before = this.before()!;
      const d = this.draft();
      this.draft.set({
        wordmark: d.wordmark === before.wordmark ? now.wordmark : d.wordmark,
        accent: d.accent === before.accent ? now.accent : d.accent,
      });
      this.before.set(now);
      this.look.set(now);
      this.instance.set(now.brand);
      this.conflict.set(true);
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    }
  }
}

/** The refused logo codes of picogit's appearance API, with the catalogue key that says each. */
const LOGO_CODES: Record<string, string> = {
  too_large: 'admin.instance_theme.logo_too_large',
  not_image: 'admin.instance_theme.logo_not_accepted',
  too_many_pixels: 'admin.instance_theme.logo_too_many_pixels',
};

/** The error of a failed request in picogit's shape, or the status alone. */
function refusal(err: unknown): Refusal {
  if (!(err instanceof HttpErrorResponse)) return { status: 0, code: '', message: String(err), fields: [] };
  const e = (err.error as { error?: Partial<Refusal> } | null)?.error ?? {};
  return { status: err.status, code: e.code ?? '', message: e.message ?? '', fields: e.fields ?? [] };
}

/** The bytes of a file as base64, without the `data:` prefix. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
