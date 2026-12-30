/**
 * Bytes as people read them (`500 B`, `1.5 KB`, `25.0 MB`): always one decimal above the
 * byte range, climbing to GB for the sizes media actually reaches. The one formatter every
 * surface shares - app, admin and showcase previously each carried a variant that disagreed
 * on rounding and on whether GB existed.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}
