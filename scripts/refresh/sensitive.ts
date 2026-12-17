// What a generated data file may never contain: a credential's name with a value, a key or token in a known form, a
// private key block or an email address (tree.ts checks every candidate file against it). Shared with the filing
// reader (filingReader.ts), which writes text quoted from SEC filings and must keep every such quote publishable.
export const forbidden = /(?:^|[^a-z])(?:api[_ -]?key|access[_ -]?token|secret|password|authorization|SEC_CONTACT_EMAIL)\s*["']?\s*[:=]|-----BEGIN |gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;

/** Text a generated file cannot publish: anything `forbidden` matches, a script or frame tag, or a NUL. */
export const unsafeText = (text: string) => forbidden.test(text) || /<(?:script|iframe)\b/i.test(text) || /\u0000/.test(text);
