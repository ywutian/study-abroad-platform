/** Synthetic live smoke: no business tools, raw responses, or credentials in output. */
import { ConfigService } from '@nestjs/config';
import { OpenAIProvider } from '../src/modules/ai-agent/providers/openai.provider';
import { runtimeModel } from '../src/modules/ai-agent/providers/runtime-model';
import { requestEmbeddings } from '../src/modules/ai-agent/memory/embedding-contract';
import {
  LLMChatRequest,
  LLMProviderError,
  upstreamErrorSlug,
} from '../src/modules/ai-agent/providers/llm-provider.types';

async function main() {
  if (!process.argv.includes('--live')) throw Error('LIVE_OPT_IN_REQUIRED');
  if (process.argv.includes('--embedding-only')) {
    if (!process.env.OPENAI_API_KEY) throw Error('EMBEDDING_CONFIG_REQUIRED');
    const vectors = await requestEmbeddings(
      process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      process.env.OPENAI_API_KEY,
      'text-embedding-3-small',
      ['Synthetic connection check.'],
      15000,
    );
    console.log(
      JSON.stringify({
        scenario: 'embedding',
        pass: vectors.length === 1 && vectors[0].length === 1536,
      }),
    );
    if (vectors.length !== 1 || vectors[0].length !== 1536)
      process.exitCode = 1;
    return;
  }
  if (!process.env.OPENAI_CHAT_API_KEY)
    throw Error('DEDICATED_CHAT_CONFIG_REQUIRED');
  if (process.argv.includes('--schema-only')) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await fetch(
        `${process.env.OPENAI_CHAT_BASE_URL}/responses`,
        {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${process.env.OPENAI_CHAT_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: process.env.OPENAI_CHAT_MODEL,
            stream: true,
            store: false,
            instructions: 'Follow the requested output exactly.',
            input: [
              {
                role: 'user',
                content: [{ type: 'input_text', text: 'Reply exactly OK.' }],
              },
            ],
          }),
        },
      );
      if (!response.ok) {
        console.log(
          JSON.stringify({
            scenario: 'schema',
            pass: false,
            httpStatus: response.status,
          }),
        );
        process.exitCode = 1;
        return;
      }
      reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let pending = '',
        received = 0,
        complete = false;
      const seen = new Set<string>();
      while (!complete) {
        const { value, done } = await reader.read();
        received += value?.byteLength ?? 0;
        if (received > 2 * 1024 * 1024) throw Error('SCHEMA_TOO_LARGE');
        pending += decoder.decode(value, { stream: !done });
        const lines = pending.split('\n');
        pending = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (raw === '[DONE]') continue;
          const event = JSON.parse(raw);
          const type = event.type;
          if (typeof type !== 'string' || !/^[a-z._]+$/.test(type))
            throw Error('SCHEMA_INVALID');
          if (!seen.has(type)) {
            seen.add(type);
            console.log(
              JSON.stringify({
                scenario: 'schema',
                event: type,
                fields: Object.keys(event).filter((key) =>
                  /^[a-z_]+$/.test(key),
                ),
                hasModel: typeof event.response?.model === 'string',
                hasUsage: Boolean(event.response?.usage),
                status: [
                  'completed',
                  'in_progress',
                  'queued',
                  'failed',
                  'incomplete',
                ].includes(event.response?.status)
                  ? event.response.status
                  : undefined,
              }),
            );
          }
          if (type === 'response.completed')
            complete = event.response?.status === 'completed';
          if (
            type === 'error' ||
            type === 'response.failed' ||
            type === 'response.incomplete'
          )
            throw Error('SCHEMA_FAILED');
        }
        if (done) break;
      }
      console.log(JSON.stringify({ scenario: 'schema', pass: complete }));
      if (!complete) process.exitCode = 1;
    } finally {
      clearTimeout(timer);
      controller.abort();
      void reader?.cancel().catch(() => undefined);
    }
    return;
  }
  const provider = new OpenAIProvider(
    new ConfigService({ ...process.env, AI_REQUEST_TIMEOUT_MS: 30000 }),
  );
  const model = runtimeModel((key) => process.env[key]);
  const common: LLMChatRequest = {
    model,
    systemPrompt:
      'Synthetic interface acceptance. Follow the requested output exactly.',
    messages: [{ role: 'user', content: 'Reply exactly OK.' }],
    maxTokens: 1000,
    timeoutMs: 30000,
  };
  let failures = 0;
  const scenarios = ['ordinary', 'stream', 'structured', 'tool'] as const;
  const selected = process.env.CHAT_PROBE_SCENARIOS?.split(',') ?? [
    ...scenarios,
  ];
  if (
    !selected.length ||
    selected.some(
      (scenario) => !scenarios.some((allowed) => allowed === scenario),
    )
  )
    throw Error('PROBE_SCENARIO_INVALID');
  for (const scenario of scenarios.filter((scenario) =>
    selected.includes(scenario),
  )) {
    const start = Date.now();
    try {
      let pass = false,
        totalTokens = 0;
      if (scenario === 'stream') {
        let text = '',
          done = false;
        for await (const chunk of provider.chatStream(common)) {
          if (chunk.type === 'content') text += chunk.content;
          if (chunk.type === 'done') {
            done = chunk.model === model;
            totalTokens = chunk.usage?.totalTokens ?? 0;
          }
        }
        pass = done && text.trim() === 'OK' && totalTokens > 0;
      } else {
        const request: LLMChatRequest = { ...common };
        if (scenario === 'structured') {
          request.messages = [
            {
              role: 'user',
              content: 'Return JSON with ok=true and label="synthetic".',
            },
          ];
          request.providerOptions = {
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'synthetic_contract',
                strict: true,
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    label: { type: 'string' },
                  },
                  required: ['ok', 'label'],
                  additionalProperties: false,
                },
              },
            },
          };
        }
        if (scenario === 'tool') {
          request.messages = [
            {
              role: 'user',
              content:
                'Call synthetic_echo with value="synthetic". Do not write an answer.',
            },
          ];
          request.tools = [
            {
              name: 'synthetic_echo',
              description: 'Inert contract fixture, never executed.',
              parameters: {
                type: 'object',
                properties: { value: { type: 'string' } },
                required: ['value'],
              },
            },
          ];
          request.toolChoice = { name: 'synthetic_echo' };
        }
        const result = await provider.chat(request);
        totalTokens = result.usage?.totalTokens ?? 0;
        pass = result.model === model && totalTokens > 0;
        if (scenario === 'ordinary')
          pass &&=
            result.finishReason === 'stop' && result.content.trim() === 'OK';
        if (scenario === 'structured') {
          const parsed = JSON.parse(result.content);
          pass &&=
            result.finishReason === 'stop' &&
            parsed.ok === true &&
            parsed.label === 'synthetic' &&
            Object.keys(parsed).length === 2;
        }
        if (scenario === 'tool') {
          pass &&=
            result.finishReason === 'tool_calls' &&
            result.toolCalls?.length === 1 &&
            result.toolCalls[0].name === 'synthetic_echo' &&
            result.toolCalls[0].arguments.value === 'synthetic';
          if (pass && result.toolCalls) {
            const followup = await provider.chat({
              ...request,
              toolChoice: 'none',
              messages: [
                ...request.messages,
                {
                  role: 'assistant',
                  content: result.content,
                  toolCalls: result.toolCalls,
                },
                {
                  role: 'tool',
                  toolCallId: result.toolCalls[0].id,
                  content: 'synthetic-echo-ok',
                },
                { role: 'user', content: 'Now reply exactly OK.' },
              ],
            });
            totalTokens += followup.usage?.totalTokens ?? 0;
            pass &&=
              followup.model === model &&
              (followup.usage?.totalTokens ?? 0) > 0 &&
              followup.finishReason === 'stop' &&
              followup.content.trim() === 'OK' &&
              !followup.toolCalls?.length;
          }
        }
      }
      if (!pass) failures++;
      console.log(
        JSON.stringify({
          scenario,
          pass,
          totalTokens,
          durationMs: Date.now() - start,
        }),
      );
    } catch (error) {
      failures++;
      console.log(
        JSON.stringify({
          scenario,
          pass: false,
          reason:
            error instanceof LLMProviderError ? error.code : 'CONTRACT_INVALID',
          durationMs: Date.now() - start,
        }),
      );
    }
  }
  if (failures) process.exitCode = 1;
}
void main().catch((error) => {
  console.log(
    JSON.stringify({
      pass: false,
      reason:
        error instanceof LLMProviderError ? error.code : 'PROBE_CONFIG_INVALID',
      ...(error instanceof LLMProviderError
        ? {
            httpStatus: error.httpStatus,
            slug: upstreamErrorSlug(error.message),
          }
        : {}),
    }),
  );
  process.exitCode = 1;
});
