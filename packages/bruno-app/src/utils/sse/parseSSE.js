/**
 * Minimal, tolerant Server-Sent Events parser.
 *
 * Follows the event-stream framing rules closely enough for response preview
 * purposes:
 *   - events are separated by a blank line
 *   - `data:` lines are concatenated with "\n"
 *   - `event:`, `id:` and `retry:` are captured
 *   - lines starting with ":" are comments and are ignored
 *   - a leading single space after the colon is stripped
 *
 * The parser is intentionally forgiving: a stream that was cut mid-event still
 * yields the partial trailing event, so the merged view can render whatever has
 * arrived so far while the request is still running.
 *
 * @param {string} rawText raw SSE body
 * @returns {Array<{ event: string, id: string, retry: string|null, data: string, raw: string }>}
 */
export const parseSSE = (rawText) => {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return [];
  }

  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\n+/);
  const events = [];

  for (const block of blocks) {
    if (!block.trim()) {
      continue;
    }

    const lines = block.split('\n');
    const dataLines = [];
    let event = '';
    let id = '';
    let retry = null;
    let hasField = false;

    for (const line of lines) {
      // Comment line (`: keep-alive`, `: ping` ...)
      if (line.startsWith(':')) {
        continue;
      }

      const separatorIndex = line.indexOf(':');
      const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
      let value = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1);

      // A single leading space is part of the framing, not the value.
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }

      switch (field) {
        case 'data':
          dataLines.push(value);
          hasField = true;
          break;
        case 'event':
          event = value;
          hasField = true;
          break;
        case 'id':
          id = value;
          hasField = true;
          break;
        case 'retry':
          retry = value;
          hasField = true;
          break;
        default:
          break;
      }
    }

    if (!hasField) {
      continue;
    }

    events.push({
      event,
      id,
      retry,
      data: dataLines.join('\n'),
      raw: block
    });
  }

  return events;
};

export default parseSSE;
