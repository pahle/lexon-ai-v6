export function buildAttributedOoxmlFragment(input: {
  bytes: Uint8Array;
  author: string;
  maximumBytes?: number;
}): { ooxml: string; bytes: number; revisionCount: number };
