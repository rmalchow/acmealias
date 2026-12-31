// The console app's words: English always, each other language loaded when it is shown (the kit's per-language modules).
import type { MessageSet } from '@picoalias/shared';
import { messages as en } from './i18n/console/en';
import { loaders } from './i18n/console/index';

export const CONSOLE_MESSAGES: MessageSet = { en, loaders };
