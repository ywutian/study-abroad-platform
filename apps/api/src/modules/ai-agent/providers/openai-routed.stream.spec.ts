import { ConfigService } from '@nestjs/config';
import { getTools, ToolName } from '../config/tools.config';
import { OpenAIProvider } from './openai.provider';
import {
  LLMChatRequest,
  LLMErrorCode,
  LLMStreamChunk,
} from './llm-provider.types';

const request: LLMChatRequest = {
  model: 'gpt-5.4-mini',
  systemPrompt: 'Synthetic',
  messages: [{ role: 'user', content: 'Synthetic' }],
  routed: true,
  timeoutMs: 1000,
  maxTokens: 500,
};
function payload(
  delta: Record<string, unknown>,
  finish_reason: string | null = null,
) {
  return {
    model: request.model,
    choices: [{ index: 0, delta, finish_reason }],
  };
}
function events(tool = false): Array<Record<string, unknown> | string> {
  return [
    payload({ role: 'assistant' }),
    ...(tool
      ? [
          payload({
            tool_calls: [
              {
                index: 0,
                id: 'tool_1',
                type: 'function',
                function: { name: 'read_', arguments: '{"id":' },
              },
            ],
          }),
          payload({
            tool_calls: [
              {
                index: 0,
                function: { name: 'school', arguments: '"SYNTHETIC"}' },
              },
            ],
          }),
        ]
      : [payload({ content: '你好' })]),
    payload({}, tool ? 'tool_calls' : 'stop'),
    {
      choices: [],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    },
    '[DONE]',
  ];
}
function response(
  items: Array<Record<string, unknown> | string>,
  bytewise = false,
) {
  const text = items
    .map(
      (i) => `data: ${typeof i === 'string' ? i : JSON.stringify(i)}\r\n\r\n`,
    )
    .join('');
  const bytes = new TextEncoder().encode(text);
  let pos = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (pos >= bytes.length) {
          controller.close();
          return;
        }
        const end = bytewise ? pos + 1 : bytes.length;
        controller.enqueue(bytes.slice(pos, end));
        pos = end;
      },
    }),
  );
}
describe('Routed OpenAI transport', () => {
  let fetchMock: jest.Mock;
  const original = global.fetch;
  const provider = new OpenAIProvider({
    get: (key: string, fallback?: unknown) =>
      ({
        OPENAI_API_KEY: 'synthetic',
        OPENAI_BASE_URL: 'https://relay.example/openai/v1',
      })[key] ?? fallback,
  } as ConfigService);
  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;
  });
  afterEach(() => {
    global.fetch = original;
    jest.useRealTimers();
  });

  it('aggregates streaming-only GPT for ordinary callers with verified model and usage', async () => {
    fetchMock.mockResolvedValue(response(events(), true));
    expect(await provider.chat(request)).toEqual({
      content: '你好',
      model: request.model,
      finishReason: 'stop',
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20 },
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 500,
    });
    expect(init.signal?.aborted).toBe(true);
  });
  it('does not reclassify embedded authentication errors or corrupt UTF-8 as retryable network errors', async () => {
    for (const res of [
      response([
        { error: { type: 'authentication_error', message: 'PRIVATE' } },
      ]),
      new Response(new Uint8Array([0xff])),
    ]) {
      fetchMock.mockResolvedValue(res);
      await expect(provider.chat(request)).rejects.toMatchObject({
        code: LLMErrorCode.INVALID_RESPONSE,
        retryable: false,
      });
    }
  });
  it('validates split tool names, IDs, arguments and final state before returning tools', async () => {
    fetchMock.mockResolvedValue(response(events(true), true));
    const result = await provider.chat({
      ...request,
      tools: [
        {
          name: 'read_school',
          description: 'Synthetic',
          parameters: {
            type: 'object',
            properties: { id: { type: 'string' } },
            required: ['id'],
          },
        },
      ],
    });
    expect(result.toolCalls).toEqual([
      { id: 'tool_1', name: 'read_school', arguments: { id: 'SYNTHETIC' } },
    ]);
  });
  it.each([
    ['missing task', [{ agent: 'essay' }]],
    ['incorrect task type', [{ agent: 'essay', task: 42 }]],
    ['unsupported agent', [{ agent: 'unknown', task: 'Review draft' }]],
    [
      'invalid second call',
      [{ agent: 'essay', task: 'Review draft' }, { agent: 'school' }],
    ],
  ] as const)(
    'withholds the whole delegation batch for %s',
    async (_case, argumentsList) => {
      const tail = events(true).slice(-3);
      fetchMock.mockResolvedValue(
        response([
          payload({
            tool_calls: argumentsList.map((args, index) => ({
              index,
              id: `call_${index}`,
              type: 'function',
              function: {
                name: ToolName.DELEGATE_TO_AGENT,
                arguments: JSON.stringify(args),
              },
            })),
          }),
          ...tail,
        ]),
      );
      const emitted: LLMStreamChunk[] = [];
      const consume = async () => {
        for await (const chunk of provider.chatStream({
          ...request,
          tools: getTools([ToolName.DELEGATE_TO_AGENT]),
        }))
          emitted.push(chunk);
      };
      const failure: unknown = await consume().catch((error: unknown) => error);
      expect(emitted).toEqual([]);
      expect(failure).toMatchObject({
        code: LLMErrorCode.INVALID_RESPONSE,
        retryable: false,
      });
    },
  );

  it.each([undefined, 'gpt-5.5'])(
    'blocks absent or swapped model %s before streaming content',
    async (model) => {
      const items = events();
      items[0] = { ...payload({ role: 'assistant' }), model };
      fetchMock.mockResolvedValue(response(items));
      const output: LLMStreamChunk[] = [];
      await expect(
        (async () => {
          for await (const c of provider.chatStream(request)) output.push(c);
        })(),
      ).rejects.toMatchObject({ code: LLMErrorCode.MODEL_MISMATCH });
      expect(output).toEqual([]);
    },
  );
  it.each([
    'missing_done',
    'missing_finish',
    'missing_usage',
    'wrong_tool',
    'invalid_json',
    'bad_usage',
    'two_choices',
    'truncated_tool',
  ])('fails closed on %s', async (mutation) => {
    let items = events(
      mutation.includes('tool') || mutation === 'invalid_json',
    );
    if (mutation === 'missing_done') items = items.slice(0, -1);
    if (mutation === 'missing_finish') items = items.filter((_, i) => i !== 2);
    if (mutation === 'missing_usage') items = items.filter((_, i) => i !== 3);
    if (mutation === 'invalid_json')
      items[2] = payload({
        tool_calls: [
          { index: 0, function: { name: 'school', arguments: 'NOT_JSON' } },
        ],
      });
    if (mutation === 'truncated_tool') items[3] = payload({}, 'length');
    if (mutation === 'bad_usage')
      items[3] = {
        choices: [],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 1 },
      };
    if (mutation === 'two_choices')
      items[1] = {
        model: request.model,
        choices: [
          { index: 0, delta: {} },
          { index: 1, delta: {} },
        ],
      };
    fetchMock.mockResolvedValue(response(items));
    await expect(
      provider.chat({
        ...request,
        tools:
          mutation === 'wrong_tool'
            ? []
            : [
                {
                  name: 'read_school',
                  description: 'synthetic',
                  parameters: { type: 'object', properties: {}, required: [] },
                },
              ],
      }),
    ).rejects.toMatchObject({ code: LLMErrorCode.INVALID_RESPONSE });
  });
  it.each([
    [401, LLMErrorCode.AUTHENTICATION],
    // 403 is a drained balance or a missing entitlement, not a bad credential.
    [403, LLMErrorCode.PERMISSION_DENIED],
    [429, LLMErrorCode.RATE_LIMIT],
    [503, LLMErrorCode.SERVER_ERROR],
  ])('sanitizes HTTP %s', async (status, code) => {
    fetchMock.mockResolvedValue(
      new Response('PRIVATE_CREDENTIAL', { status: Number(status) }),
    );
    await expect(provider.chat(request)).rejects.toMatchObject({
      code,
      httpStatus: Number(status),
      // The status must reach the message: callers log error.message, so
      // without it a 404 and a 400 are indistinguishable in production logs.
      message: `Routed OpenAI ${code} (HTTP ${status})`,
    });
  });
  // An unfunded OpenAI account answers 429, not 403 — so "no credits" and
  // "too many requests" share a status. Without the slug the production log
  // says RATE_LIMIT for both, which is the same blindness that made a drained
  // relay read as an authentication fault for eleven days.
  it('names a known upstream slug on the error', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        '{"error":{"code":"insufficient_quota","message":"PRIVATE_DETAIL"}}',
        { status: 429 },
      ),
    );
    await expect(provider.chat(request)).rejects.toMatchObject({
      code: LLMErrorCode.RATE_LIMIT,
      message: 'Routed OpenAI RATE_LIMIT (HTTP 429: insufficient_quota)',
    });
  });

  it('never leaks body text when no known slug matches', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"error":{"message":"PRIVATE_DETAIL_XYZ"}}', {
        status: 400,
      }),
    );
    await expect(provider.chat(request)).rejects.toMatchObject({
      message: 'Routed OpenAI INVALID_REQUEST (HTTP 400)',
    });
    await expect(provider.chat(request)).rejects.not.toMatchObject({
      message: expect.stringContaining('PRIVATE_DETAIL_XYZ'),
    });
  });

  it('does not deliver a buffered tool call after the deadline during a consumer pause', async () => {
    jest.useFakeTimers();
    fetchMock.mockResolvedValue(
      response([payload({ content: 'Before deadline' }), ...events(true)]),
    );
    const iterator = provider.chatStream({
      ...request,
      timeoutMs: 10,
      tools: [
        {
          name: 'read_school',
          description: 'Read a school',
          parameters: { type: 'object', properties: {}, required: [] },
        },
      ],
    });
    try {
      await expect(iterator.next()).resolves.toMatchObject({
        value: { type: 'content', content: 'Before deadline' },
      });
      await jest.advanceTimersByTimeAsync(11);

      await expect(iterator.next()).rejects.toMatchObject({
        code: LLMErrorCode.NETWORK_ERROR,
        streamFailure: { reason: 'deadline' },
      });
    } finally {
      await iterator.return(undefined);
    }
  });

  it('preserves an upstream status without waiting past the deadline for an error hint', async () => {
    jest.useFakeTimers();
    fetchMock.mockResolvedValue(
      new Response(new ReadableStream({}), { status: 401 }),
    );

    let failure: unknown;
    const pending = provider
      .chat({ ...request, timeoutMs: 10 })
      .catch((error: unknown) => {
        failure = error;
      });
    try {
      await jest.advanceTimersByTimeAsync(11);
      expect(failure).toMatchObject({
        code: LLMErrorCode.AUTHENTICATION,
        httpStatus: 401,
        retryable: false,
      });
    } finally {
      await jest.advanceTimersByTimeAsync(250);
      await pending;
    }
  });

  it('ignores an error hint past the bounded prefix of a single chunk', async () => {
    fetchMock.mockResolvedValue(
      new Response('x'.repeat(2048) + 'insufficient_quota', { status: 429 }),
    );

    await expect(provider.chat(request)).rejects.toMatchObject({
      code: LLMErrorCode.RATE_LIMIT,
      message: 'Routed OpenAI RATE_LIMIT (HTTP 429)',
    });
  });

  it('keeps reasoning effort under routed policy control', async () => {
    fetchMock.mockResolvedValue(response(events()));
    await provider.chat({
      ...request,
      reasoningEffort: 'none',
      providerOptions: { reasoning_effort: 'high' },
    });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toMatchObject({
      reasoning_effort: 'none',
    });
  });

  it('cancels the transport when the consumer stops early', async () => {
    fetchMock.mockResolvedValue(response(events()));
    const iterator = provider.chatStream(request);
    expect((await iterator.next()).value?.type).toBe('content');
    await iterator.return(undefined);
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(
      true,
    );
  });
  it('bounds the entire body read by the deadline', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(
      async (_url: unknown, init: RequestInit) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init.signal?.addEventListener(
                'abort',
                () => controller.error(new Error('PRIVATE')),
                { once: true },
              );
            },
          }),
        ),
    );
    const assertion = expect(
      provider.chat({ ...request, timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: LLMErrorCode.NETWORK_ERROR });
    await jest.advanceTimersByTimeAsync(11);
    await assertion;
  });
  it.each(['fetch', 'read', 'cancel'])(
    'settles when %s never resolves even after transport abort',
    async (phase) => {
      jest.useFakeTimers();
      const never = () => new Promise<never>(() => undefined);
      if (phase === 'fetch') fetchMock.mockImplementation(never);
      else {
        const bytes = new TextEncoder().encode(
          events()
            .map(
              (item) =>
                `data: ${typeof item === 'string' ? item : JSON.stringify(item)}\n\n`,
            )
            .join(''),
        );
        fetchMock.mockResolvedValue(
          new Response(
            new ReadableStream({
              start(controller) {
                if (phase === 'cancel') controller.enqueue(bytes);
              },
              cancel: never,
            }),
          ),
        );
      }
      let settled = false;
      let errorCode: unknown;
      const pending = provider.chat({ ...request, timeoutMs: 10 }).then(
        () => {
          settled = true;
        },
        (error: unknown) => {
          settled = true;
          errorCode =
            error instanceof Error && 'code' in error
              ? error.code
              : 'UNEXPECTED';
        },
      );
      await jest.advanceTimersByTimeAsync(20);
      expect(settled).toBe(true);
      await pending;
      expect(errorCode).toBe(
        phase === 'cancel' ? undefined : LLMErrorCode.NETWORK_ERROR,
      );
      expect(jest.getTimerCount()).toBe(0);
    },
  );
  it('preserves authentication errors when response-body cancellation hangs', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        new ReadableStream({
          cancel: () => new Promise<never>(() => undefined),
        }),
        { status: 401 },
      ),
    );
    await expect(provider.chat(request)).rejects.toMatchObject({
      code: LLMErrorCode.AUTHENTICATION,
      retryable: false,
    });
  });
  it('rejects late success even if the timer callback has not run yet', async () => {
    jest.useFakeTimers();
    let resolveFetch!: (value: Response) => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const assertion = expect(
      provider.chat({ ...request, timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: LLMErrorCode.NETWORK_ERROR });
    jest.setSystemTime(Date.now() + 100);
    resolveFetch(response(events()));
    await assertion;
    expect(jest.getTimerCount()).toBe(0);
  });
  it('does not change legacy non-streaming transport when routing is off', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'legacy' }, finish_reason: 'stop' }],
        }),
      ),
    );
    await provider.chat({ ...request, routed: false });
    expect(
      JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)
        .stream,
    ).toBe(false);
  });
});
