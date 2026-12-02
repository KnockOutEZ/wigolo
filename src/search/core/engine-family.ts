// Engines that serve results from the same upstream index. Fusion counts a
// family as one vote: the same index asked twice is one opinion, not
// corroboration. An engine not listed is its own family.
const FAMILY: Readonly<Record<string, string>> = {
  bing: 'bing',
  bing_news: 'bing',
  duckduckgo: 'bing',
  'ddg-image': 'bing',
};

export function engineFamily(engineName: string): string {
  return FAMILY[engineName] ?? engineName;
}
