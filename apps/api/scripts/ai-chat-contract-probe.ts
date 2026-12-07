/** Synthetic live smoke: no business tools, raw responses, or credentials in output. */
import { ConfigService } from '@nestjs/config';
import { OpenAIProvider } from '../src/modules/ai-agent/providers/openai.provider';
import { runtimeModel } from '../src/modules/ai-agent/providers/runtime-model';
import { requestEmbeddings } from '../src/modules/ai-agent/memory/embedding-contract';
import {
  LLMChatRequest,
  LLMProviderError,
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
    console.log(JSON.stringify({ scenario: 'embedding', pass: vectors.length === 1 && vectors[0].length === 1536 }));
    if (vectors.length !== 1 || vectors[0].length !== 1536) process.exitCode = 1;
    return;
  }
  if (!process.env.OPENAI_CHAT_API_KEY)
    throw Error('DEDICATED_CHAT_CONFIG_REQUIRED');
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
  const scenarios = [
    'ordinary',
    'stream',
    'structured',
    'tool',
  ] as const;
  const selected = process.env.CHAT_PROBE_SCENARIOS?.split(',') ?? [...scenarios];
  if (!selected.length || selected.some((scenario) => !scenarios.some((allowed) => allowed === scenario)))
    throw Error('PROBE_SCENARIO_INVALID');
  for (const scenario of scenarios.filter((scenario) => selected.includes(scenario))) {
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
        if (scenario === 'tool')
          pass &&=
            result.finishReason === 'tool_calls' &&
            result.toolCalls?.length === 1 &&
            result.toolCalls[0].name === 'synthetic_echo' &&
            result.toolCalls[0].arguments.value === 'synthetic';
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
  console.log(JSON.stringify({ pass: false, reason: error instanceof LLMProviderError ? error.code : 'PROBE_CONFIG_INVALID' }));
  process.exitCode = 1;
});
