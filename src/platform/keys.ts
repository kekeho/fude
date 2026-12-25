export const APPLE = typeof navigator === 'undefined' || !/Windows|Linux|Android/.test(navigator.userAgent)

/** ショートカットの修飾キー。Mac は ⌘ だけで、Ctrl は OS の Emacs 風のキー操作（⌃P で上の行へ、など）に残す。Windows と Linux は Ctrl。 */
export const cmdKey = (e: { metaKey: boolean; ctrlKey: boolean }, apple = APPLE) => (apple ? e.metaKey : e.ctrlKey)
