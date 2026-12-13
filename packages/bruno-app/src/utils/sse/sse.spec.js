import { parseSSE } from './parseSSE';
import { detectStreamFormat, STREAM_FORMATS } from './formats';
import { mergeStream } from './mergeStream';

const sseText = (payloads) => payloads.map((payload) => `data: ${payload}`).join('\n\n') + '\n\n';

describe('parseSSE', () => {
  it('returns an empty array for non-string / empty input', () => {
    expect(parseSSE('')).toEqual([]);
    expect(parseSSE(undefined)).toEqual([]);
  });

  it('joins multiple data lines and captures event/id', () => {
    const raw = 'event: message\nid: 1\ndata: line1\ndata: line2\n\ndata: third\n\n';
    const events = parseSSE(raw);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ event: 'message', id: '1', data: 'line1\nline2' });
    expect(events[1]).toMatchObject({ event: '', id: '', data: 'third' });
  });

  it('ignores comment lines', () => {
    const events = parseSSE(': keep-alive\n\ndata: value\n\n');
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe('value');
  });

  it('handles CRLF and a trailing partial event', () => {
    const events = parseSSE('data: a\r\n\r\ndata: {"b":2}');
    expect(events).toHaveLength(2);
    expect(events[0].data).toBe('a');
    expect(events[1].data).toBe('{"b":2}');
  });
});

describe('detectStreamFormat', () => {
  const detect = (payloads) => detectStreamFormat(parseSSE(sseText(payloads)));

  it('detects OpenAI chat chunks', () => {
    const format = detect([
      '{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"hi"}}]}'
    ]);
    expect(format).toBe(STREAM_FORMATS.OPENAI_CHAT);
  });

  it('detects legacy completions', () => {
    const format = detect([
      '{"id":"1","object":"text_completion","choices":[{"index":0,"text":"hi"}]}'
    ]);
    expect(format).toBe(STREAM_FORMATS.OPENAI_COMPLETIONS);
  });

  it('detects Anthropic messages', () => {
    const format = detect([
      '{"type":"message_start","message":{"id":"m","role":"assistant"}}',
      '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}'
    ]);
    expect(format).toBe(STREAM_FORMATS.ANTHROPIC_MESSAGES);
  });

  it('detects Gemini candidates', () => {
    const format = detect([
      '{"candidates":[{"content":{"parts":[{"text":"hi"}],"role":"model"}}]}'
    ]);
    expect(format).toBe(STREAM_FORMATS.GEMINI);
  });

  it('detects Ollama chat and generate', () => {
    expect(detect(['{"message":{"role":"assistant","content":"hi"},"done":false}'])).toBe(
      STREAM_FORMATS.OLLAMA_CHAT
    );
    expect(detect(['{"response":"hi","done":false}'])).toBe(STREAM_FORMATS.OLLAMA_GENERATE);
  });

  it('falls back to generic for unknown / non-JSON payloads', () => {
    expect(detect(['plain text chunk'])).toBe(STREAM_FORMATS.GENERIC);
    expect(detect(['{"foo":"bar"}'])).toBe(STREAM_FORMATS.GENERIC);
  });
});

describe('mergeStream - OpenAI chat', () => {
  it('concatenates delta.content and rebuilds a chat.completion object', () => {
    const raw = sseText([
      '{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek","choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}',
      '{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek","choices":[{"index":0,"delta":{"content":"你好"}}]}',
      '{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek","choices":[{"index":0,"delta":{"content":"，世界"}}]}',
      '{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":10}}',
      '[DONE]'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.OPENAI_CHAT);

    expect(merged.text).toBe('你好，世界');
    expect(merged.object.object).toBe('chat.completion');
    expect(merged.object.id).toBe('c1');
    expect(merged.object.model).toBe('deepseek');
    expect(merged.object.choices[0].message).toMatchObject({ role: 'assistant', content: '你好，世界' });
    expect(merged.object.choices[0].finish_reason).toBe('stop');
    expect(merged.object.usage).toEqual({ total_tokens: 10 });
  });

  it('keeps reasoning_content out of the main text', () => {
    const raw = sseText([
      '{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"reasoning_content":"先思考"}}]}',
      '{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"再回答"}}]}'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.OPENAI_CHAT);

    expect(merged.text).toBe('再回答');
    expect(merged.reasoning).toBe('先思考');
    expect(merged.object.choices[0].message.reasoning_content).toBe('先思考');
  });

  it('merges tool_calls by index', () => {
    const raw = sseText([
      '{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"lookup","arguments":"{\\"q\\":"}}]}}]}',
      '{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"x\\"}"}}]}}]}'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.OPENAI_CHAT);
    const toolCalls = merged.object.choices[0].message.tool_calls;

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0]).toMatchObject({ id: 'call_1', type: 'function' });
    expect(toolCalls[0].function.name).toBe('lookup');
    expect(toolCalls[0].function.arguments).toBe('{"q":"x"}');
  });
});

describe('mergeStream - Anthropic messages', () => {
  it('merges text deltas and thinking into content', () => {
    const raw = sseText([
      '{"type":"message_start","message":{"id":"msg_1","model":"claude","role":"assistant","usage":{"input_tokens":5}}}',
      '{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
      '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"思考中"}}',
      '{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
      '{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"你好"}}',
      '{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"呀"}}',
      '{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.ANTHROPIC_MESSAGES);

    expect(merged.text).toBe('你好呀');
    expect(merged.reasoning).toBe('思考中');
    expect(merged.object).toMatchObject({ id: 'msg_1', type: 'message', role: 'assistant', stop_reason: 'end_turn' });
    expect(merged.object.content[0]).toEqual({ type: 'thinking', text: '思考中' });
    expect(merged.object.content[1]).toEqual({ type: 'text', text: '你好呀' });
  });
});

describe('mergeStream - Gemini', () => {
  it('concatenates candidate text parts', () => {
    const raw = sseText([
      '{"candidates":[{"content":{"parts":[{"text":"Hello "}],"role":"model"}}]}',
      '{"candidates":[{"content":{"parts":[{"text":"world"}],"role":"model"},"finishReason":"STOP"}],"usageMetadata":{"totalTokenCount":9}}'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.GEMINI);

    expect(merged.text).toBe('Hello world');
    expect(merged.object.candidates[0].content.parts[0].text).toBe('Hello world');
    expect(merged.object.usageMetadata).toEqual({ totalTokenCount: 9 });
  });
});

describe('mergeStream - Ollama', () => {
  it('merges chat message content', () => {
    const raw = sseText([
      '{"model":"llama3","message":{"role":"assistant","content":"Hel"},"done":false}',
      '{"model":"llama3","message":{"role":"assistant","content":"lo"},"done":false}',
      '{"model":"llama3","message":{"role":"assistant","content":""},"done":true,"done_reason":"stop","eval_count":4}'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.OLLAMA_CHAT);

    expect(merged.text).toBe('Hello');
    expect(merged.object).toMatchObject({ model: 'llama3', done: true, done_reason: 'stop', eval_count: 4 });
    expect(merged.object.message.content).toBe('Hello');
  });

  it('merges generate response', () => {
    const raw = sseText([
      '{"model":"llama3","response":"Hel","done":false}',
      '{"model":"llama3","response":"lo","done":true,"done_reason":"stop"}'
    ]);

    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.OLLAMA_GENERATE);

    expect(merged.text).toBe('Hello');
    expect(merged.object).toMatchObject({ response: 'Hello', done: true });
  });
});

describe('mergeStream - generic', () => {
  it('joins raw payloads and exposes no object', () => {
    const raw = sseText(['hello', 'world']);
    const merged = mergeStream(parseSSE(raw), STREAM_FORMATS.GENERIC);

    expect(merged.text).toBe('hello\nworld');
    expect(merged.object).toBeNull();
  });

  it('does not throw on malformed JSON when using a structured format', () => {
    const raw = sseText(['not json at all']);
    expect(() => mergeStream(parseSSE(raw), STREAM_FORMATS.OPENAI_CHAT)).not.toThrow();
  });
});
