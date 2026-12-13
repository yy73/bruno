/**
 * Stream format registry + auto detection.
 *
 * Each format knows how to recognize its payload shape and how to merge the
 * per-chunk deltas into a single, readable result.
 */

export const STREAM_FORMATS = {
  OPENAI_CHAT: 'openai-chat',
  OPENAI_COMPLETIONS: 'openai-completions',
  ANTHROPIC_MESSAGES: 'anthropic-messages',
  GEMINI: 'gemini',
  OLLAMA_CHAT: 'ollama-chat',
  OLLAMA_GENERATE: 'ollama-generate',
  GENERIC: 'generic'
};

/**
 * Display labels for the format override dropdown.
 * Keys follow the same order as detection priority.
 */
export const STREAM_FORMAT_LABELS = {
  [STREAM_FORMATS.OPENAI_CHAT]: 'OpenAI Chat',
  [STREAM_FORMATS.OPENAI_COMPLETIONS]: 'OpenAI Completions',
  [STREAM_FORMATS.ANTHROPIC_MESSAGES]: 'Anthropic Messages',
  [STREAM_FORMATS.GEMINI]: 'Gemini',
  [STREAM_FORMATS.OLLAMA_CHAT]: 'Ollama Chat',
  [STREAM_FORMATS.OLLAMA_GENERATE]: 'Ollama Generate',
  [STREAM_FORMATS.GENERIC]: 'Generic'
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const parseEventData = (event) => {
  const raw = typeof event?.data === 'string' ? event.data : '';
  const trimmed = raw.trim();

  if (!trimmed || trimmed === '[DONE]') {
    return { ok: false, value: null, done: trimmed === '[DONE]', raw };
  }

  try {
    return { ok: true, value: JSON.parse(trimmed), done: false, raw };
  } catch {
    return { ok: false, value: null, done: false, raw };
  }
};

const isOpenAIChatChunk = (payload) => {
  if (!isObject(payload)) return false;
  if (payload.object === 'chat.completion.chunk') return true;
  if (!Array.isArray(payload.choices)) return false;

  return payload.choices.some((choice) => isObject(choice?.delta));
};

const isOpenAICompletionsChunk = (payload) => {
  if (!isObject(payload)) return false;
  if (!Array.isArray(payload.choices)) return false;

  return payload.choices.some((choice) => isObject(choice) && typeof choice.text === 'string');
};

const isAnthropicChunk = (payload) => {
  if (!isObject(payload)) return false;
  if (typeof payload.type !== 'string') return false;

  return /^(message_|content_block_)/.test(payload.type);
};

const isGeminiChunk = (payload) => {
  if (!isObject(payload)) return false;
  if (!Array.isArray(payload.candidates)) return false;

  return payload.candidates.some((candidate) => Array.isArray(candidate?.content?.parts));
};

const isOllamaChatChunk = (payload) => {
  if (!isObject(payload)) return false;
  if (!isObject(payload.message)) return false;

  return typeof payload.message.content === 'string' || Array.isArray(payload.message.tool_calls);
};

const isOllamaGenerateChunk = (payload) => {
  if (!isObject(payload)) return false;

  return typeof payload.response === 'string';
};

const DETECTORS = [
  [STREAM_FORMATS.OPENAI_CHAT, isOpenAIChatChunk],
  [STREAM_FORMATS.OPENAI_COMPLETIONS, isOpenAICompletionsChunk],
  [STREAM_FORMATS.ANTHROPIC_MESSAGES, isAnthropicChunk],
  [STREAM_FORMATS.GEMINI, isGeminiChunk],
  [STREAM_FORMATS.OLLAMA_CHAT, isOllamaChatChunk],
  [STREAM_FORMATS.OLLAMA_GENERATE, isOllamaGenerateChunk]
];

/**
 * Detects the stream format from the parsed events.
 *
 * A format only wins when *every* JSON payload matches it, which avoids
 * mis-detecting a generic stream that happens to contain one familiar chunk.
 *
 * @param {Array} events result of `parseSSE`
 * @returns {string} one of STREAM_FORMATS
 */
export const detectStreamFormat = (events = []) => {
  if (!Array.isArray(events) || events.length === 0) {
    return STREAM_FORMATS.GENERIC;
  }

  const payloads = [];

  for (const event of events) {
    const parsed = parseEventData(event);
    if (parsed.ok) {
      payloads.push(parsed.value);
    }
  }

  if (payloads.length === 0) {
    return STREAM_FORMATS.GENERIC;
  }

  for (const [format, detector] of DETECTORS) {
    if (payloads.every((payload) => detector(payload))) {
      return format;
    }
  }

  return STREAM_FORMATS.GENERIC;
};

export { parseEventData, isObject };
