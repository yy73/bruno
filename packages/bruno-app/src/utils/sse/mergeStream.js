import { STREAM_FORMATS, parseEventData, isObject } from './formats';

/**
 * Merges parsed SSE events into a single readable result.
 *
 * Every merger returns the same shape:
 *   { format, text, reasoning, object }
 *
 * - `text`      the merged natural-language answer (what the user reads)
 * - `reasoning` the merged thinking/reasoning stream, if the format has one
 * - `object`    the reconstructed non-streaming payload, or `null` when the
 *               format has no meaningful JSON representation (generic)
 */

const joinParts = (parts) => parts.filter((part) => typeof part === 'string' && part.length > 0).join('');

const asString = (value) => (typeof value === 'string' ? value : '');

/**
 * Picks the primary text of a multi-choice result.
 * A single choice (the common case) is returned as-is; multiple choices are
 * joined with a blank line so nothing is silently dropped.
 */
const combineChoices = (choices, field) => {
  const values = choices
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((choice) => asString(choice[field]))
    .filter((value) => value.length > 0);

  return values.join('\n\n');
};

const emptyResult = (format) => ({ format, text: '', reasoning: '', object: null });

const mergeOpenAIChat = (payloads) => {
  const result = emptyResult(STREAM_FORMATS.OPENAI_CHAT);
  const choices = new Map();
  let base = {};

  for (const payload of payloads) {
    if (!isObject(payload)) continue;

    base = {
      id: base.id ?? payload.id,
      object: base.object ?? payload.object,
      created: base.created ?? payload.created,
      model: base.model ?? payload.model,
      system_fingerprint: base.system_fingerprint ?? payload.system_fingerprint
    };

    if (payload.usage) {
      base.usage = payload.usage;
    }

    if (!Array.isArray(payload.choices)) continue;

    for (const choice of payload.choices) {
      if (!isObject(choice)) continue;

      const index = Number.isInteger(choice.index) ? choice.index : 0;
      if (!choices.has(index)) {
        choices.set(index, {
          index,
          role: 'assistant',
          content: '',
          reasoning: '',
          toolCalls: new Map(),
          finishReason: null
        });
      }

      const acc = choices.get(index);
      const delta = isObject(choice.delta) ? choice.delta : {};

      if (typeof delta.role === 'string' && delta.role) {
        acc.role = delta.role;
      }
      if (typeof delta.content === 'string') {
        acc.content += delta.content;
      }
      if (typeof delta.reasoning_content === 'string') {
        acc.reasoning += delta.reasoning_content;
      }
      if (typeof delta.reasoning === 'string') {
        acc.reasoning += delta.reasoning;
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const toolCall of delta.tool_calls) {
          if (!isObject(toolCall)) continue;

          const toolIndex = Number.isInteger(toolCall.index) ? toolCall.index : acc.toolCalls.size;
          if (!acc.toolCalls.has(toolIndex)) {
            acc.toolCalls.set(toolIndex, {
              id: '',
              type: 'function',
              function: { name: '', arguments: '' }
            });
          }

          const accTool = acc.toolCalls.get(toolIndex);
          if (toolCall.id) accTool.id = accTool.id || toolCall.id;
          if (toolCall.type) accTool.type = toolCall.type;
          if (isObject(toolCall.function)) {
            if (toolCall.function.name) {
              accTool.function.name = accTool.function.name || toolCall.function.name;
            }
            if (typeof toolCall.function.arguments === 'string') {
              accTool.function.arguments += toolCall.function.arguments;
            }
          }
        }
      }

      if (choice.finish_reason) {
        acc.finishReason = choice.finish_reason;
      }
    }
  }

  const mergedChoices = Array.from(choices.values())
    .sort((a, b) => a.index - b.index)
    .map((acc) => {
      const message = { role: acc.role || 'assistant', content: acc.content };
      if (acc.reasoning) {
        message.reasoning_content = acc.reasoning;
      }
      if (acc.toolCalls.size > 0) {
        message.tool_calls = Array.from(acc.toolCalls.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, tool]) => tool);
      }

      return { index: acc.index, message, finish_reason: acc.finishReason ?? 'stop' };
    });

  result.text = combineChoices(mergedChoices.map((choice) => ({ index: choice.index, text: choice.message.content })), 'text');
  result.reasoning = combineChoices(
    mergedChoices.map((choice) => ({ index: choice.index, text: choice.message.reasoning_content })),
    'text'
  );

  result.object = {
    ...(base.id ? { id: base.id } : {}),
    object: 'chat.completion',
    ...(base.created ? { created: base.created } : {}),
    ...(base.model ? { model: base.model } : {}),
    ...(base.system_fingerprint ? { system_fingerprint: base.system_fingerprint } : {}),
    choices: mergedChoices,
    ...(base.usage ? { usage: base.usage } : {})
  };

  return result;
};

const mergeOpenAICompletions = (payloads) => {
  const result = emptyResult(STREAM_FORMATS.OPENAI_COMPLETIONS);
  const choices = new Map();
  let base = {};

  for (const payload of payloads) {
    if (!isObject(payload)) continue;

    base = {
      id: base.id ?? payload.id,
      created: base.created ?? payload.created,
      model: base.model ?? payload.model,
      system_fingerprint: base.system_fingerprint ?? payload.system_fingerprint
    };
    if (payload.usage) base.usage = payload.usage;

    if (!Array.isArray(payload.choices)) continue;

    for (const choice of payload.choices) {
      if (!isObject(choice)) continue;

      const index = Number.isInteger(choice.index) ? choice.index : 0;
      if (!choices.has(index)) {
        choices.set(index, { index, text: '', finishReason: null });
      }

      const acc = choices.get(index);
      if (typeof choice.text === 'string') acc.text += choice.text;
      if (choice.finish_reason) acc.finishReason = choice.finish_reason;
    }
  }

  const mergedChoices = Array.from(choices.values())
    .sort((a, b) => a.index - b.index)
    .map((acc) => ({ index: acc.index, text: acc.text, finish_reason: acc.finishReason ?? 'stop' }));

  result.text = combineChoices(mergedChoices, 'text');
  result.object = {
    ...(base.id ? { id: base.id } : {}),
    object: 'text_completion',
    ...(base.created ? { created: base.created } : {}),
    ...(base.model ? { model: base.model } : {}),
    ...(base.system_fingerprint ? { system_fingerprint: base.system_fingerprint } : {}),
    choices: mergedChoices,
    ...(base.usage ? { usage: base.usage } : {})
  };

  return result;
};

const mergeAnthropicMessages = (payloads) => {
  const result = emptyResult(STREAM_FORMATS.ANTHROPIC_MESSAGES);
  const blocks = new Map();
  let base = { id: null, model: null, role: 'assistant', usage: null, stopReason: null };

  for (const payload of payloads) {
    if (!isObject(payload)) continue;

    switch (payload.type) {
      case 'message_start': {
        const message = isObject(payload.message) ? payload.message : {};
        base.id = base.id ?? message.id;
        base.model = base.model ?? message.model;
        base.role = message.role ?? base.role;
        base.usage = message.usage ?? base.usage;
        if (Array.isArray(message.content)) {
          for (const block of message.content) {
            if (!isObject(block)) continue;
            const index = Number.isInteger(block.index) ? block.index : blocks.size;
            blocks.set(index, { index, type: block.type ?? 'text', text: asString(block.text) });
          }
        }
        break;
      }
      case 'content_block_start': {
        const index = Number.isInteger(payload.index) ? payload.index : blocks.size;
        const block = isObject(payload.content_block) ? payload.content_block : {};
        blocks.set(index, {
          index,
          type: block.type ?? 'text',
          text: asString(block.text)
        });
        break;
      }
      case 'content_block_delta': {
        const index = Number.isInteger(payload.index) ? payload.index : 0;
        if (!blocks.has(index)) {
          blocks.set(index, { index, type: 'text', text: '' });
        }
        const acc = blocks.get(index);
        const delta = isObject(payload.delta) ? payload.delta : {};
        if (delta.type === 'thinking_delta') {
          acc.type = 'thinking';
          acc.text += asString(delta.thinking);
        } else if (typeof delta.text === 'string') {
          acc.text += delta.text;
        }
        break;
      }
      case 'message_delta': {
        const delta = isObject(payload.delta) ? payload.delta : {};
        if (delta.stop_reason) base.stopReason = delta.stop_reason;
        if (payload.usage) {
          base.usage = { ...(base.usage || {}), ...payload.usage };
        }
        break;
      }
      default:
        break;
    }
  }

  const content = Array.from(blocks.values())
    .sort((a, b) => a.index - b.index)
    .map((block) => ({ type: block.type, text: block.text }));

  result.text = joinParts(content.filter((block) => block.type !== 'thinking').map((block) => block.text));
  result.reasoning = joinParts(content.filter((block) => block.type === 'thinking').map((block) => block.text));
  result.object = {
    ...(base.id ? { id: base.id } : {}),
    type: 'message',
    role: base.role || 'assistant',
    ...(base.model ? { model: base.model } : {}),
    content,
    ...(base.stopReason ? { stop_reason: base.stopReason } : {}),
    ...(base.usage ? { usage: base.usage } : {})
  };

  return result;
};

const mergeGemini = (payloads) => {
  const result = emptyResult(STREAM_FORMATS.GEMINI);
  let role = 'model';
  let usageMetadata = null;
  let modelVersion = null;
  const textParts = [];
  const reasoningParts = [];
  const finishReasons = new Set();

  for (const payload of payloads) {
    if (!isObject(payload)) continue;

    if (payload.modelVersion) modelVersion = modelVersion ?? payload.modelVersion;
    if (payload.usageMetadata) usageMetadata = payload.usageMetadata;

    if (!Array.isArray(payload.candidates)) continue;

    for (const candidate of payload.candidates) {
      if (!isObject(candidate)) continue;

      if (candidate.content?.role) role = candidate.content.role;
      if (candidate.finishReason) finishReasons.add(candidate.finishReason);

      const parts = candidate.content?.parts;
      if (!Array.isArray(parts)) continue;

      for (const part of parts) {
        if (!isObject(part)) continue;

        if (typeof part.text === 'string') {
          if (part.thought === true) {
            reasoningParts.push(part.text);
          } else {
            textParts.push(part.text);
          }
        }
      }
    }
  }

  result.text = joinParts(textParts);
  result.reasoning = joinParts(reasoningParts);
  result.object = {
    candidates: [
      {
        content: { parts: [{ text: result.text }], role },
        ...(finishReasons.size > 0 ? { finishReason: Array.from(finishReasons).pop() } : {})
      }
    ],
    ...(usageMetadata ? { usageMetadata } : {}),
    ...(modelVersion ? { modelVersion } : {})
  };

  return result;
};

const mergeOllamaChat = (payloads) => {
  const result = emptyResult(STREAM_FORMATS.OLLAMA_CHAT);
  let content = '';
  let reasoning = '';
  let base = {};

  for (const payload of payloads) {
    if (!isObject(payload)) continue;

    base = {
      model: base.model ?? payload.model,
      created_at: base.created_at ?? payload.created_at
    };

    if (isObject(payload.message)) {
      if (typeof payload.message.content === 'string') content += payload.message.content;
      if (typeof payload.message.thinking === 'string') reasoning += payload.message.thinking;
    }

    if (payload.done === true) {
      base.done = true;
      base.done_reason = payload.done_reason ?? base.done_reason;
      for (const key of ['total_duration', 'load_duration', 'prompt_eval_count', 'eval_count', 'eval_duration']) {
        if (payload[key] !== undefined) base[key] = payload[key];
      }
    }
  }

  result.text = content;
  result.reasoning = reasoning;
  result.object = {
    ...(base.model ? { model: base.model } : {}),
    ...(base.created_at ? { created_at: base.created_at } : {}),
    message: { role: 'assistant', content },
    ...(reasoning ? { thinking: reasoning } : {}),
    done: base.done === true,
    ...(base.done_reason ? { done_reason: base.done_reason } : {}),
    ...(base.total_duration !== undefined ? { total_duration: base.total_duration } : {}),
    ...(base.eval_count !== undefined ? { eval_count: base.eval_count } : {})
  };

  return result;
};

const mergeOllamaGenerate = (payloads) => {
  const result = emptyResult(STREAM_FORMATS.OLLAMA_GENERATE);
  let text = '';
  let thinking = '';
  let base = {};

  for (const payload of payloads) {
    if (!isObject(payload)) continue;

    base = {
      model: base.model ?? payload.model,
      created_at: base.created_at ?? payload.created_at
    };

    if (typeof payload.response === 'string') text += payload.response;
    if (typeof payload.thinking === 'string') thinking += payload.thinking;

    if (payload.done === true) {
      base.done = true;
      base.done_reason = payload.done_reason ?? base.done_reason;
      for (const key of ['total_duration', 'load_duration', 'prompt_eval_count', 'eval_count', 'eval_duration']) {
        if (payload[key] !== undefined) base[key] = payload[key];
      }
    }
  }

  result.text = text;
  result.reasoning = thinking;
  result.object = {
    ...(base.model ? { model: base.model } : {}),
    ...(base.created_at ? { created_at: base.created_at } : {}),
    response: text,
    ...(thinking ? { thinking } : {}),
    done: base.done === true,
    ...(base.done_reason ? { done_reason: base.done_reason } : {}),
    ...(base.total_duration !== undefined ? { total_duration: base.total_duration } : {}),
    ...(base.eval_count !== undefined ? { eval_count: base.eval_count } : {})
  };

  return result;
};

const mergeGeneric = (events, payloads) => {
  const result = emptyResult(STREAM_FORMATS.GENERIC);

  const chunks = [];
  for (const payload of payloads) {
    if (typeof payload === 'string') {
      chunks.push(payload);
    } else {
      chunks.push(JSON.stringify(payload, null, 2));
    }
  }

  // Nothing parsed as JSON: fall back to the raw `data:` values verbatim.
  if (chunks.length === 0) {
    for (const event of events) {
      const raw = asString(event?.data).trim();
      if (raw && raw !== '[DONE]') {
        chunks.push(raw);
      }
    }
  }

  result.text = chunks.join('\n');
  result.object = null;

  return result;
};

const MERGERS = {
  [STREAM_FORMATS.OPENAI_CHAT]: mergeOpenAIChat,
  [STREAM_FORMATS.OPENAI_COMPLETIONS]: mergeOpenAICompletions,
  [STREAM_FORMATS.ANTHROPIC_MESSAGES]: mergeAnthropicMessages,
  [STREAM_FORMATS.GEMINI]: mergeGemini,
  [STREAM_FORMATS.OLLAMA_CHAT]: mergeOllamaChat,
  [STREAM_FORMATS.OLLAMA_GENERATE]: mergeOllamaGenerate
};

/**
 * @param {Array} events parsed SSE events
 * @param {string} formatId one of STREAM_FORMATS
 * @returns {{ format: string, text: string, reasoning: string, object: object|null }}
 */
export const mergeStream = (events = [], formatId = STREAM_FORMATS.GENERIC) => {
  const safeEvents = Array.isArray(events) ? events : [];
  const payloads = [];

  for (const event of safeEvents) {
    const parsed = parseEventData(event);
    if (parsed.ok) {
      payloads.push(parsed.value);
    }
  }

  const merger = MERGERS[formatId];

  if (!merger) {
    return mergeGeneric(safeEvents, payloads);
  }

  try {
    const merged = merger(payloads);
    return { ...merged, format: formatId };
  } catch (error) {
    // A malformed chunk must never break the response pane.
    return mergeGeneric(safeEvents, payloads);
  }
};

export default mergeStream;
