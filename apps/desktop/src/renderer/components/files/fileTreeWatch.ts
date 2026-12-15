/**
 * Local watch / silent refresh dirs: root + expanded.
 */
export function watchDirsForExpanded(expanded: Iterable<string>): string[] {
  return [...new Set(["", ...expanded])];
}
