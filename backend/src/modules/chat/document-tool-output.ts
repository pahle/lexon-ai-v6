/** Client-bound document-tool outputs carry metadata and activity only.
 * Document/excerpt text remains in the authoritative server-side operation
 * receipt for model continuity, but is never copied onto the chat client wire
 * where generic operation rendering would put large untrusted text in the DOM. */
export function sanitizeDocumentToolOutputForClient(
  toolName: string,
  output: unknown,
): unknown {
  if (
    output === null ||
    typeof output !== 'object' ||
    Array.isArray(output)
  )
    return output;
  const clone = structuredClone(output) as Record<string, unknown>;
  if (toolName === 'read_documents' && Array.isArray(clone.documents)) {
    clone.documents = clone.documents.map((document) => {
      if (
        document === null ||
        typeof document !== 'object' ||
        Array.isArray(document)
      )
        return document;
      const item = { ...(document as Record<string, unknown>) };
      if (Array.isArray(item.segments))
        item.segments = item.segments.map((segment) => {
          if (
            segment === null ||
            typeof segment !== 'object' ||
            Array.isArray(segment)
          )
            return segment;
          const copy = { ...(segment as Record<string, unknown>) };
          delete copy.text;
          return copy;
        });
      return item;
    });
  }
  if (toolName === 'find_in_document' && Array.isArray(clone.matches)) {
    clone.matches = clone.matches.map((match) => {
      if (match === null || typeof match !== 'object' || Array.isArray(match))
        return match;
      const copy = { ...(match as Record<string, unknown>) };
      delete copy.excerpt;
      return copy;
    });
  }
  return clone;
}
