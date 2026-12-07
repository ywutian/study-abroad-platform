import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { resolveOpenAIChatConfig } from './openai-chat.config';
import { validateEnv } from './env.validation';
import { OpenAIProvider } from '../../modules/ai-agent/providers/openai.provider';
import { runtimeModel } from '../../modules/ai-agent/providers/runtime-model';
import { EmbeddingService } from '../../modules/ai-agent/memory/embedding.service';
import { RedisService } from '../redis/redis.service';

const legacy = {
  OPENAI_API_KEY: 'synthetic-embedding',
  OPENAI_BASE_URL: 'https://embedding.example/v1',
  OPENAI_MODEL: 'gpt-4o-mini',
};
const dedicated = {
  OPENAI_CHAT_API_KEY: 'synthetic-chat',
  OPENAI_CHAT_BASE_URL: 'https://chat.example/v1/',
  OPENAI_CHAT_MODEL: 'gpt-5.4',
  OPENAI_CHAT_TRANSPORT: 'sse',
  OPENAI_CHAT_REASONING_EFFORT: 'none',
};
const config = (overrides: Record<string, unknown> = {}) =>
  new ConfigService({ ...legacy, ...overrides });
const resolve = (values: Record<string, string | undefined>) =>
  resolveOpenAIChatConfig((key) => values[key]);
function sse() {
  const frames = [
    {
      model: 'gpt-5.4',
      choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }],
    },
    {
      choices: [],
      usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
    },
    '[DONE]',
  ];
  return new Response(
    frames
      .map((f) => `data: ${typeof f === 'string' ? f : JSON.stringify(f)}\n\n`)
      .join(''),
  );
}
describe('dedicated chat boundary', () => {
  const original = global.fetch;
  afterEach(() => {
    global.fetch = original;
    jest.restoreAllMocks();
  });
  it('opts into subscription transport without sending an unenforceable upstream token cap', async () => {
    const values = {
      ...dedicated,
      OPENAI_CHAT_TOKEN_LIMIT_MODE: 'application',
    };
    const mock = jest.fn().mockResolvedValue(sse());
    global.fetch = mock;
    await new OpenAIProvider(config(values)).chat({
      model: 'gpt-5.4',
      systemPrompt: 'Synthetic',
      messages: [],
      maxTokens: 128,
    });
    const body = JSON.parse(mock.mock.calls[0][1].body);
    expect(body).not.toHaveProperty('max_completion_tokens');
    expect(body).not.toHaveProperty('max_tokens');
    expect(body.stream).toBe(true);
  });
  it('requires streaming for application output limits', () => {
    expect(() =>
      resolve({
        ...dedicated,
        OPENAI_CHAT_TOKEN_LIMIT_MODE: 'application',
        OPENAI_CHAT_TRANSPORT: 'json',
      }),
    ).toThrow('OPENAI_CHAT configuration');
  });
  it('rejects an oversized subscription response and aborts its transport', async () => {
    const oversized = (await sse().text()).replace(
      '"content":"OK"',
      `"content":"${'X'.repeat(40)}"`,
    );
    const mock = jest.fn().mockResolvedValue(new Response(oversized));
    global.fetch = mock;
    await expect(
      new OpenAIProvider(
        config({
          ...dedicated,
          OPENAI_CHAT_TOKEN_LIMIT_MODE: 'application',
        }),
      ).chat({
        model: 'gpt-5.4',
        systemPrompt: '',
        messages: [],
        maxTokens: 1,
      }),
    ).rejects.toMatchObject({ code: 'OUTPUT_LIMIT', retryable: false });
    expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it('holds oversized subscription tool arguments without exposing an executable tool', async () => {
    const frames = [
      {
        model: 'gpt-5.4',
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'tool_1',
                  type: 'function',
                  function: {
                    name: 'confirm',
                    arguments: JSON.stringify({ value: 'X'.repeat(80) }),
                  },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      },
    ];
    const mock = jest
      .fn()
      .mockResolvedValue(
        new Response(
          frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
        ),
      );
    global.fetch = mock;
    const emitted: unknown[] = [];
    const consume = async () => {
      for await (const chunk of new OpenAIProvider(
        config({ ...dedicated, OPENAI_CHAT_TOKEN_LIMIT_MODE: 'application' }),
      ).chatStream({
        model: 'gpt-5.4',
        systemPrompt: '',
        messages: [],
        maxTokens: 4,
        tools: [
          {
            name: 'confirm',
            description: 'Synthetic',
            parameters: {
              type: 'object',
              properties: { value: { type: 'string' } },
              required: ['value'],
            },
          },
        ],
      }))
        emitted.push(chunk);
    };
    await expect(consume()).rejects.toMatchObject({
      code: 'OUTPUT_LIMIT',
      retryable: false,
    });
    expect(emitted).toEqual([]);
    expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it('keeps upstream token caps under server control', async () => {
    const mock = jest.fn().mockResolvedValue(sse());
    global.fetch = mock;
    await new OpenAIProvider(config(dedicated)).chat({
      model: 'gpt-5.4',
      systemPrompt: '',
      messages: [],
      maxTokens: 128,
      providerOptions: {
        max_completion_tokens: 999,
        max_tokens: 999,
        max_output_tokens: 999,
      },
    });
    const body = JSON.parse(mock.mock.calls[0][1].body);
    expect(body.max_completion_tokens).toBe(128);
    expect(body).not.toHaveProperty('max_tokens');
    expect(body).not.toHaveProperty('max_output_tokens');
  });
  it('keeps the legacy default and resolves the dedicated runtime model', () => {
    expect(resolve(legacy)).toMatchObject({
      apiKey: legacy.OPENAI_API_KEY,
      baseUrl: legacy.OPENAI_BASE_URL,
      streamOnly: false,
    });
    expect(runtimeModel((key) => config(dedicated).get(key))).toBe('gpt-5.4');
    expect(
      runtimeModel((key) =>
        config({
          ...dedicated,
          LLM_PROVIDER: 'anthropic',
          ANTHROPIC_MODEL: 'claude-sonnet-5',
        }).get(key),
      ),
    ).toBe('claude-sonnet-5');
  });
  it.each(['OPENAI_CHAT_API_KEY', 'OPENAI_CHAT_BASE_URL', 'OPENAI_CHAT_MODEL'])(
    'rejects missing %s even if legacy fallback exists',
    (key) => {
      expect(() =>
        resolve({ ...legacy, ...dedicated, [key]: undefined }),
      ).toThrow('OPENAI_CHAT configuration');
      expect(() => resolve({ ...legacy, ...dedicated, [key]: ' ' })).toThrow(
        'OPENAI_CHAT configuration',
      );
    },
  );
  it.each([
    'http://chat.example/v1',
    'https://user:private@chat.example/v1',
    'https://chat.example/v1?key=private',
    'https://chat.example/v1#private',
    'invalid',
  ])('rejects unsafe URLs without disclosing values', (url) => {
    expect(() => resolve({ ...dedicated, OPENAI_CHAT_BASE_URL: url })).toThrow(
      'OPENAI_CHAT configuration is incomplete or invalid',
    );
  });
  it('validates the atomic settings at environment startup', () => {
    const env = {
      DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/test',
      JWT_SECRET: 'synthetic-secret-long-enough',
      JWT_REFRESH_SECRET: 'synthetic-refresh-long-enough',
      NODE_ENV: 'test',
      ...legacy,
    };
    expect(() =>
      validateEnv({
        ...env,
        OPENAI_CHAT_BASE_URL: dedicated.OPENAI_CHAT_BASE_URL,
      }),
    ).toThrow('OPENAI_CHAT configuration');
    expect(validateEnv({ ...env, ...dedicated }).OPENAI_CHAT_MODEL).toBe(
      'gpt-5.4',
    );
  });
  it('collects SSE for non-routed callers without sending the embedding key', async () => {
    const mock = jest.fn().mockResolvedValue(sse());
    global.fetch = mock;
    const result = await new OpenAIProvider(config(dedicated)).chat({
      model: 'gpt-5.4',
      systemPrompt: 'Synthetic',
      messages: [],
    });
    expect(result).toMatchObject({
      content: 'OK',
      model: 'gpt-5.4',
      usage: { totalTokens: 6 },
    });
    expect(String(mock.mock.calls[0][0])).toBe(
      'https://chat.example/v1/chat/completions',
    );
    const init = mock.mock.calls[0][1];
    expect(init.headers.Authorization).toBe('Bearer synthetic-chat');
    expect(JSON.parse(init.body)).toMatchObject({
      stream: true,
      reasoning_effort: 'none',
      stream_options: { include_usage: true },
    });
    expect(JSON.stringify(init)).not.toContain('synthetic-embedding');
  });
  it('restores DeepSeek chat with max_tokens and no GPT reasoning option', async () => {
    const deepseek = {
      ...dedicated,
      OPENAI_CHAT_MODEL: 'deepseek-v4-pro',
      OPENAI_CHAT_TRANSPORT: 'sse',
      OPENAI_CHAT_REASONING_EFFORT: undefined,
    };
    expect(resolve(deepseek)).toMatchObject({ streamOnly: true });
    expect(runtimeModel((key) => config(deepseek).get(key))).toBe(
      'deepseek-v4-pro',
    );
    const mock = jest
      .fn()
      .mockResolvedValue(
        new Response(
          (await sse().text()).replaceAll('gpt-5.4', 'deepseek-v4-pro'),
        ),
      );
    global.fetch = mock;
    const result = await new OpenAIProvider(config(deepseek)).chat({
      model: 'deepseek-v4-pro',
      systemPrompt: 'Synthetic',
      messages: [],
      maxTokens: 128,
    });
    expect(result).toMatchObject({ model: 'deepseek-v4-pro', content: 'OK' });
    const body = JSON.parse(mock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      model: 'deepseek-v4-pro',
      stream: true,
      max_tokens: 128,
    });
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(body).not.toHaveProperty('max_completion_tokens');
    expect(body).not.toHaveProperty('max_output_tokens');
  });
  it.each(['deepseek-fabricated', 'deepseek-v4-pro/other', ''])(
    'rejects unconfigured DeepSeek model %s',
    (model) => {
      expect(() => resolve({ ...dedicated, OPENAI_CHAT_MODEL: model })).toThrow(
        'OPENAI_CHAT configuration',
      );
    },
  );
  it('leaves actual embedding HTTP requests on the old key, endpoint and model', async () => {
    const vector = Array.from({ length: 1536 }, (_, index) =>
      index === 0 ? 1 : 0,
    );
    const mock = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'text-embedding-3-small',
          data: [{ index: 0, embedding: vector }],
        }),
      ),
    );
    global.fetch = mock;
    const embedding = new EmbeddingService(
      {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
      } as unknown as RedisService,
      config(dedicated),
    );
    expect(await embedding.embed('synthetic fixture')).toEqual(vector);
    expect(mock.mock.calls[0][0]).toBe(
      'https://embedding.example/v1/embeddings',
    );
    expect(mock.mock.calls[0][1].headers.Authorization).toBe(
      'Bearer synthetic-embedding',
    );
    expect(JSON.parse(mock.mock.calls[0][1].body).model).toBe(
      'text-embedding-3-small',
    );
    expect(JSON.stringify(mock.mock.calls)).not.toContain('synthetic-chat');
  });
  it('does not leak upstream HTTP bodies or transport causes in errors/logs', async () => {
    const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    global.fetch = jest
      .fn()
      .mockResolvedValue(new Response('PRIVATE_SYNTHETIC', { status: 401 }));
    const request = {
      model: 'gpt-4o-mini',
      systemPrompt: 'Synthetic',
      messages: [],
    };
    await expect(
      new OpenAIProvider(config()).chat(request),
    ).rejects.toMatchObject({ code: 'AUTHENTICATION' });
    expect(JSON.stringify(logger.mock.calls)).not.toContain(
      'PRIVATE_SYNTHETIC',
    );
    global.fetch = jest.fn().mockRejectedValue(new Error('PRIVATE_SYNTHETIC'));
    const error = await new OpenAIProvider(config())
      .chat(request)
      .catch((e: Error) => e);
    expect(JSON.stringify(error)).not.toContain('PRIVATE_SYNTHETIC');
  });
});
