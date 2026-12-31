import { firstValueFrom } from 'rxjs';
import { ApiKeyCreated, ApiService, confirm, Dialogs, t } from '@picoalias/shared';
import { ApiKeyRowLike } from './api-key-table';
import { openApiKeyRevealModal } from './apikey-reveal.modal';

/**
 * Rotation and revocation, the same for a project key and a system key.
 *
 * ROTATE IS CONFIRMED because it is not a refresh: it mints a second live credential with the same
 * authority. The service leaves the old key working (design D3: create, deploy, then revoke — so the
 * window between the two never has a gap), and the dialog says exactly that. The successor's secret
 * is shown once, in the same undismissable reveal a creation uses.
 *
 * Both resolve true when something changed, so the caller reloads its list.
 */
export async function rotateKey(dialogs: Dialogs, api: ApiService, k: ApiKeyRowLike): Promise<boolean> {
  const ok = await confirm(dialogs, {
    title: t('console.keys.rotate_title', { name: keyName(k) }),
    message: t('console.keys.rotate_message'),
    detail: k.note ? k.identifier : undefined,
    okText: t('console.keys.rotate'),
  });
  if (!ok) return false;
  const created = await firstValueFrom(api.post<ApiKeyCreated>(`/keys/${k.id}/rotate`));
  openApiKeyRevealModal(dialogs, created);
  return true;
}

export async function revokeKey(dialogs: Dialogs, api: ApiService, k: ApiKeyRowLike): Promise<boolean> {
  const ok = await confirm(dialogs, {
    title: t('console.keys.revoke_title', { name: keyName(k) }),
    message: t('console.keys.revoke_message'),
    detail: k.note ? k.identifier : undefined,
    okText: t('console.keys.revoke'),
    danger: true,
  });
  if (!ok) return false;
  await firstValueFrom(api.delete(`/keys/${k.id}`));
  return true;
}

/** A key as people know it: its note in quotes, or its identifier when it has none. */
function keyName(k: ApiKeyRowLike): string {
  return k.note ? `“${k.note}”` : k.identifier;
}
