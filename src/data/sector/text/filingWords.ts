// A filing's document as text with its spaces collapsed: the form the quotes in parts-text.json are copied from,
// so code can find each one word for word.

import { htmlToText } from "@/data/documents/text";

export function filingWords(html: string): string {
  return htmlToText(html)
    .parts.map((part) => part.text)
    .join("\n")
    .replace(/\s+/g, " ");
}
