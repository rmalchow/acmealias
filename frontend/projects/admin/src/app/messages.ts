// The admin app's words: English always, each other language loaded when it is shown (the kit's per-language modules).
import type { MessageSet } from '@picoalias/shared';
import { messages as en } from './i18n/admin/en';
import { loaders } from './i18n/admin/index';

export const ADMIN_MESSAGES: MessageSet = { en, loaders };
