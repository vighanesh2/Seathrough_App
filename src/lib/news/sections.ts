/**
 * Google News topic sections. A question that is only a section word ("business",
 * "tech", "sports") reads that section's feed. Its headlines won't repeat the
 * word, so ranking must not filter them by keyword (see rankArticles).
 */

/** Section ids, keyed by the words a student would say. */
const SECTION_WORDS: Array<{ section: string; words: string[] }> = [
  { section: "BUSINESS", words: ["business", "economy", "economic", "finance", "markets", "market", "stocks"] },
  { section: "TECHNOLOGY", words: ["technology", "tech"] },
  { section: "WORLD", words: ["world", "international", "global"] },
  { section: "NATION", words: ["nation", "national", "politics", "political"] },
  { section: "SPORTS", words: ["sports", "sport"] },
  { section: "SCIENCE", words: ["science"] },
  { section: "HEALTH", words: ["health"] },
  { section: "ENTERTAINMENT", words: ["entertainment"] },
];

/**
 * Topic section for a query made only of section words, else null. Mixed
 * queries ("stock market") are keyword searches, not sections.
 */
export function sectionFor(query: string): string | null {
  const words = query.toLowerCase().match(/[a-z]+/g) ?? [];
  if (!words.length) return null;
  for (const { section, words: list } of SECTION_WORDS) {
    if (words.every((w) => list.includes(w))) return section;
  }
  return null;
}
