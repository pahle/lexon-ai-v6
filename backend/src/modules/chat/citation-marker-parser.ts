const OPEN_DELIMITER = '〔';
const CLOSE_DELIMITER = '〕';
const MARKER_PREFIX = '〔cite c="';
// A valid marker is small by contract: a 36-character version UUID, a bounded
// integer chunk index, and at most 240 quote characters after JSON string
// escaping. The cap keeps malformed opening delimiters bounded instead of
// letting them hold back the stream forever.
const MAX_MARKER_RAW_LENGTH = 640;
const MAX_QUOTE_LENGTH = 240;
const MAX_CHUNK_INDEX = 2_147_483_647;

const MARKER_PATTERN =
  /^〔cite c="([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}):([0-9]+)" q="((?:\\u[0-9a-fA-F]{4}|\\["\\/bfnrt]|[^"\\〕])*)"〕$/u;

export interface ParsedCitationMarker {
  readonly documentVersionId: string;
  readonly chunkIndex: number;
  readonly quote: string;
  /** UTF-16 offset in the stripped display text, matching JavaScript string indexing. */
  readonly position: number;
}

export interface CitationMarkerParserOutput {
  readonly text: string;
  readonly citations: readonly ParsedCitationMarker[];
}

export interface CitationMarkerParser {
  push(chunk: string): CitationMarkerParserOutput;
  finish(): CitationMarkerParserOutput;
}

function parseMarker(
  raw: string,
): Omit<ParsedCitationMarker, 'position'> | null {
  const match = MARKER_PATTERN.exec(raw);
  if (!match) return null;
  const chunkIndexText = match[2]!;
  if (!/^(0|[1-9][0-9]*)$/.test(chunkIndexText)) return null;
  const chunkIndex = Number(chunkIndexText);
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex > MAX_CHUNK_INDEX)
    return null;
  let quote: string;
  try {
    quote = JSON.parse(`"${match[3]!}"`) as string;
  } catch {
    return null;
  }
  if (quote.length > MAX_QUOTE_LENGTH) return null;
  return {
    documentVersionId: match[1]!.toLowerCase(),
    chunkIndex,
    quote,
  };
}

function couldBeMarkerPrefix(candidate: string): boolean {
  return candidate.length < MARKER_PREFIX.length
    ? MARKER_PREFIX.startsWith(candidate)
    : candidate.startsWith(MARKER_PREFIX);
}

/**
 * Incrementally strips strict inline citation markers from model text.
 *
 * Square brackets have no significance to this parser. Only U+3010 starts a
 * holdback window, and that window is bounded by the maximum well-formed
 * marker length; malformed or never-closed markers are ordinary display text.
 */
export function createCitationMarkerParser(): CitationMarkerParser {
  let buffer = '';
  let strippedLength = 0;

  function drain(final: boolean): CitationMarkerParserOutput {
    let text = '';
    const citations: ParsedCitationMarker[] = [];
    const emit = (value: string) => {
      text += value;
      strippedLength += value.length;
    };

    let cursor = 0;
    while (cursor < buffer.length) {
      const open = buffer.indexOf(OPEN_DELIMITER, cursor);
      if (open < 0) {
        emit(buffer.slice(cursor));
        cursor = buffer.length;
        break;
      }
      if (open > cursor) emit(buffer.slice(cursor, open));
      const close = buffer.indexOf(CLOSE_DELIMITER, open + 1);
      if (close >= 0) {
        const raw = buffer.slice(open, close + 1);
        const parsed = parseMarker(raw);
        if (parsed) {
          citations.push({ ...parsed, position: strippedLength });
        } else {
          emit(raw);
        }
        cursor = close + 1;
        continue;
      }

      const candidate = buffer.slice(open);
      if (
        !final &&
        candidate.length <= MAX_MARKER_RAW_LENGTH &&
        couldBeMarkerPrefix(candidate)
      ) {
        buffer = buffer.slice(open);
        return { text, citations };
      }

      // Not a marker prefix (or a malformed candidate that exceeded the
      // bounded holdback window): the opening delimiter is ordinary text.
      emit(OPEN_DELIMITER);
      cursor = open + 1;
    }

    buffer = '';
    return { text, citations };
  }

  return {
    push(chunk) {
      buffer += chunk;
      return drain(false);
    },
    finish() {
      return drain(true);
    },
  };
}
