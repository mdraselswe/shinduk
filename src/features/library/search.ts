/**
 * One rule for every search box: each word has to be somewhere in the text,
 * in any order, whatever its capitals. Bangla letters such as ড়, ঢ় and য় can
 * be typed as one character or two and may carry invisible joiners; both
 * spellings are the same word here.
 */
export function searchText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .toLowerCase();
}

export function searchWords(query: string): string[] {
  return searchText(query).split(/\s+/).filter(Boolean);
}

export function matchesWords(text: string, words: readonly string[]): boolean {
  if (!words.length) return true;
  const ready = searchText(text);
  return words.every((word) => ready.includes(word));
}
