/**
 * Reusable pure search and sort helpers shared across ERP modules.
 * Case-insensitive and accent-insensitive so French searches ("epoxy", "dépôt", "vehicule")
 * reliably match accented records ("Époxy", "Dépôt", "Véhicule").
 */
export function normalizeQuery(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesSearch(fields: ReadonlyArray<string | number | null | undefined>, query: string): boolean {
  const needle = normalizeQuery(query);
  if (!needle) return true;
  return fields.some((field) => {
    if (field === null || field === undefined) return false;
    return normalizeQuery(String(field)).includes(needle);
  });
}

export function compareValues(a: string | number, b: string | number, direction: 'asc' | 'desc' = 'asc'): number {
  const sign = direction === 'asc' ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') {
    return (a - b) * sign;
  }
  return String(a).localeCompare(String(b), 'fr', { numeric: true, sensitivity: 'base' }) * sign;
}

export function sortItems<T>(
  items: ReadonlyArray<T>,
  selector: (item: T) => string | number,
  direction: 'asc' | 'desc' = 'asc'
): T[] {
  return [...items].sort((left, right) => compareValues(selector(left), selector(right), direction));
}
