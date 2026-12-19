/** Human-facing presentation of the machine-readable Agent Skills name. The
 * exact key remains available as metadata; lists and record titles lead with
 * the readable label instead. */
export function skillDisplayName(name: string): string {
  const words = name.split('-').filter(Boolean);
  if (words.length === 0) return name;
  return [
    words[0]![0]!.toUpperCase() + words[0]!.slice(1),
    ...words.slice(1),
  ].join(' ');
}
