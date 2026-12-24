// Generated from i18n/<tag>/kit.json by frontend/scripts/i18n.mjs. Edit the source, not this file.
export const KIT_MESSAGES = {
  "en": {
    "common.cancel": "Cancel",
    "common.confirm": "Confirm",
    "common.close": "Close",
    "common.copy": "Copy",
    "common.copied": "Copied",
    "common.from": "From",
    "common.to": "To",
    "common.optional": "(optional)",
    "common.sort": "Sort",
    "common.state": "State",
    "api_error.unreachable": "The service could not be reached.",
    "pager.pages": "Pages",
    "pager.rows_per_page": "Rows per page",
    "pager.per_page": "{n} / page",
    "pager.previous": "Previous page",
    "pager.next": "Next page",
    "pager.page_of": "Page {page} of {pages}",
  },
} as const;

export type KitKey = keyof (typeof KIT_MESSAGES)["en"];
