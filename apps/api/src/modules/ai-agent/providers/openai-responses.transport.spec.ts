import { ConfigService } from '@nestjs/config';
import {
  LLMErrorCode,
  type LLMChatRequest,
  type LLMStreamChunk,
} from './llm-provider.types';
import { OpenAIProvider } from './openai.provider';

const request: LLMChatRequest = {
  model: 'gpt-5.4',
  systemPrompt: 'Use only supplied application facts.',
  messages: [{ role: 'user', content: 'Summarize the application.' }],
  maxTokens: 128,
};

const responseModel = { id: 'resp_example', object: 'response', model: request.model };
const usage = { input_tokens: 12, output_tokens: 8, total_tokens: 20 };

const created = {
  type: 'response.created',
  response: { ...responseModel, status: 'in_progress', output: [] },
};

function completed(output: unknown[], details: Record<string, unknown> = {}) {
  return {
    type: 'response.completed',
    response: { ...responseModel, status: 'completed', output, usage, ...details },
  };
}

function message(text: string) {
  return {
    id: 'message_example',
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }],
  };
}

function textDelta(delta: string) {
  return {
    type: 'response.output_text.delta',
    delta,
    item_id: 'message_example',
    output_index: 0,
    content_index: 0,
  };
}

function sse(...events: Array<{ type: string } & Record<string, unknown>>) {
  return new Response(
    events
      .map((event, sequence_number) =>
        `event: ${event.type}\n` +
        `data: ${JSON.stringify({ ...event, sequence_number })}\n\n`,
      )
      .join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
}

const argumentsText = '{"id":"school-1"}';
const call = {
  id: 'function_example',
  call_id: 'call_example',
  type: 'function_call',
  name: 'read_school',
  arguments: argumentsText,
};
const toolDefinition = {
  name: call.name,
  description: 'Read the school details.',
  parameters: { type: 'object' as const, properties: { id: { type: 'string' } }, required: ['id'] },
};
const toolEvents = [
  {
    type: 'response.output_item.added',
    output_index: 1,
    item: { ...call, arguments: '', status: 'in_progress' },
  },
  {
    type: 'response.function_call_arguments.delta',
    output_index: 1,
    item_id: call.id,
    delta: '{"id":',
  },
  {
    type: 'response.function_call_arguments.delta',
    output_index: 1,
    item_id: call.id,
    delta: '"school-1"}',
  },
  {
    type: 'response.function_call_arguments.done',
    output_index: 1,
    item_id: call.id,
    arguments: argumentsText,
  },
  {
    type: 'response.output_item.done',
    output_index: 1,
    item: { ...call, status: 'completed' },
  },
];

async function collect(source: AsyncIterable<LLMStreamChunk>, result: LLMStreamChunk[] = []) {
  for await (const chunk of source) result.push(chunk);
  return result;
}

describe('OpenAI Provider Responses transport', () => {
  const original = global.fetch;
  let fetchMock: jest.Mock;

  function provider(limitMode = 'application') {
    const values: Record<string, string> = {
      OPENAI_CHAT_API_KEY: 'synthetic-key',
      OPENAI_CHAT_BASE_URL: 'https://relay.example/openai/v1',
      OPENAI_CHAT_MODEL: request.model,
      OPENAI_CHAT_TRANSPORT: 'responses',
      OPENAI_CHAT_REASONING_EFFORT: 'none',
      OPENAI_CHAT_TOKEN_LIMIT_MODE: limitMode,
    };
    return new OpenAIProvider({
      get: (key: string, fallback?: unknown) => values[key] ?? fallback,
    } as ConfigService);
  }

  function sent() {
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    return { url: url.toString(), init, body: JSON.parse(init.body as string) };
  }

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;
  });

  afterEach(() => {
    global.fetch = original;
  });

  it('aggregates streamed Responses for an ordinary chat and sends explicit instructions', async () => {
    fetchMock.mockResolvedValue(
      sse(created, textDelta('Application '), textDelta('summary.'), completed([message('Application summary.')])),
    );

    await expect(provider().chat(request)).resolves.toEqual({
      model: request.model,
      content: 'Application summary.',
      finishReason: 'stop',
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20 },
    });
    const { url, body, init } = sent();
    expect(url).toBe('https://relay.example/openai/v1/responses');
    expect(body).toMatchObject({
      model: request.model,
      instructions: request.systemPrompt,
      input: [{ role: 'user', content: request.messages[0].content }],
      reasoning: { effort: 'none' },
      store: false,
      stream: true,
    });
    for (const field of ['messages', 'stream_options', 'max_tokens', 'max_completion_tokens', 'max_output_tokens']) {
      expect(body).not.toHaveProperty(field);
    }
    expect(init.signal?.aborted).toBe(true);
  });

  it('passes structured JSON schemas in Responses format and retains upstream output caps', async () => {
    fetchMock.mockResolvedValue(sse(created, textDelta('{"ok":true}'), completed([message('{"ok":true}')])));
    const jsonSchema = {
      name: 'summary',
      strict: true,
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
        additionalProperties: false,
      },
    };

    const chunks = await collect(
      provider('upstream').chatStream({
        ...request,
        providerOptions: {
          response_format: { type: 'json_schema', json_schema: jsonSchema },
          max_output_tokens: 9999,
        },
      }),
    );

    expect(chunks.map(({ type }) => type)).toEqual(['content', 'done']);
    const { body } = sent();
    expect(body).toMatchObject({
      text: { format: { type: 'json_schema', ...jsonSchema } },
      max_output_tokens: 128,
    });
    expect(body).not.toHaveProperty('response_format');
  });

  it('round-trips function calls and outputs and releases exactly one validated call', async () => {
    fetchMock.mockResolvedValue(
      sse(created, ...toolEvents, completed([{ ...call, status: 'completed' }])),
    );

    const chunks = await collect(
      provider().chatStream({
        ...request,
        messages: [
          ...request.messages,
          {
            role: 'assistant',
            content: null,
            toolCalls: [{ id: 'call_prior', name: call.name, arguments: { id: 'prior' } }],
          },
          { role: 'tool', content: 'A previous result', toolCallId: 'call_prior' },
        ],
        tools: [toolDefinition],
        toolChoice: { name: call.name },
      }),
    );

    expect(chunks).toEqual([
      { type: 'tool_call_end', toolCall: { id: call.call_id, name: call.name, arguments: { id: 'school-1' } } },
      {
        type: 'done',
        model: request.model,
        finishReason: 'tool_calls',
        usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20 },
      },
    ]);
    expect(sent().body).toMatchObject({
      input: [
        { role: 'user', content: request.messages[0].content },
        { type: 'function_call', call_id: 'call_prior', name: call.name, arguments: '{"id":"prior"}' },
        { type: 'function_call_output', call_id: 'call_prior', output: 'A previous result' },
      ],
      tools: [{ type: 'function', ...toolDefinition }],
      tool_choice: { type: 'function', name: call.name },
    });
  });

  it.each([undefined, 'wrong-model'])('rejects a missing or mismatched reported model (%s)', async (model) => {
    fetchMock.mockResolvedValue(
      sse(
        { ...created, response: { ...created.response, model } },
        textDelta('Output must not escape'),
        completed([message('Output must not escape')]),
      ),
    );
    const chunks: LLMStreamChunk[] = [];

    await expect(collect(provider().chatStream(request), chunks)).rejects.toMatchObject({
      code: LLMErrorCode.MODEL_MISMATCH,
    });
    expect(chunks).toEqual([]);
  });

  it('rejects a terminal response with missing usage without releasing tools', async () => {
    fetchMock.mockResolvedValue(
      sse(created, ...toolEvents, completed([call], { usage: undefined })),
    );
    const chunks: LLMStreamChunk[] = [];

    await expect(
      collect(provider().chatStream({ ...request, tools: [toolDefinition] }), chunks),
    ).rejects.toMatchObject({ code: LLMErrorCode.INVALID_RESPONSE });
    expect(chunks).toEqual([]);
  });

  it.each(['response.failed', 'response.incomplete', 'error'])(
    'fails closed on %s before a tool can be released',
    async (type) => {
      const failure = {
        type,
        response: { ...responseModel, status: 'failed', error: { message: 'private detail' } },
      };
      fetchMock.mockResolvedValue(sse(created, ...toolEvents, failure));
      const chunks: LLMStreamChunk[] = [];
      await expect(
        collect(provider().chatStream({ ...request, tools: [toolDefinition] }), chunks),
      ).rejects.toMatchObject({ code: LLMErrorCode.INVALID_RESPONSE, retryable: false });
      expect(chunks).toEqual([]);
      expect(sent().init.signal?.aborted).toBe(true);
    },
  );

  it('aborts and withholds an oversized tool argument in application mode', async () => {
    fetchMock.mockResolvedValue(
      sse(created, toolEvents[0], { ...toolEvents[1], delta: 'X'.repeat(300) }),
    );
    const chunks: LLMStreamChunk[] = [];
    await expect(
      collect(provider().chatStream({ ...request, maxTokens: 8, tools: [toolDefinition] }), chunks),
    ).rejects.toMatchObject({ code: LLMErrorCode.OUTPUT_LIMIT, retryable: false });
    expect(chunks).toEqual([]);
    expect(sent().init.signal?.aborted).toBe(true);
  });
});
