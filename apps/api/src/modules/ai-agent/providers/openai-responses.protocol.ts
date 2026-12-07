import { LLMErrorCode, LLMProviderError } from './llm-provider.types';

export type OpenAIStreamEvent = Record<string, unknown> | '[DONE]';

function invalid(code = LLMErrorCode.INVALID_RESPONSE): LLMProviderError {
  return new LLMProviderError(`OpenAI Responses ${code}`, code, false);
}

function record(value: unknown, code?: LLMErrorCode): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(code);
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown): string {
  if (typeof value !== 'string' || !value) throw invalid();
  return value;
}

/** Project the established chat request into a stateless Responses request. */
export function openAIResponsesBody(chat: Record<string, unknown>): Record<string, unknown> {
  const instructions: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (const raw of chat.messages as Array<Record<string, unknown>>) {
    const message = record(raw, LLMErrorCode.INVALID_REQUEST);
    if (message.role === 'system' || message.role === 'developer') {
      if (typeof message.content === 'string') instructions.push(message.content);
      continue;
    }
    if (message.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: message.tool_call_id,
        output: message.content ?? '',
      });
      continue;
    }
    if (typeof message.content === 'string') {
      input.push({ role: message.role, content: message.content });
    }
    if (Array.isArray(message.tool_calls)) {
      for (const rawCall of message.tool_calls) {
        const call = record(rawCall, LLMErrorCode.INVALID_REQUEST);
        const fn = record(call.function, LLMErrorCode.INVALID_REQUEST);
        input.push({
          type: 'function_call',
          call_id: call.id,
          name: fn.name,
          arguments: fn.arguments,
        });
      }
    }
  }

  const body: Record<string, unknown> = {
    model: chat.model,
    instructions: instructions.filter(Boolean).join('\n\n'),
    input,
    store: false,
    stream: true,
  };

  if (Array.isArray(chat.tools)) {
    body.tools = chat.tools.map((raw) => ({
      type: 'function',
      strict: false,
      ...record(record(raw, LLMErrorCode.INVALID_REQUEST).function, LLMErrorCode.INVALID_REQUEST),
    }));
  }
  if (chat.tool_choice !== undefined) {
    if (typeof chat.tool_choice === 'string') {
      body.tool_choice = chat.tool_choice;
    } else {
      const choice = record(chat.tool_choice, LLMErrorCode.INVALID_REQUEST);
      body.tool_choice = {
        type: 'function',
        name: record(choice.function, LLMErrorCode.INVALID_REQUEST).name,
      };
    }
  }
  if (chat.response_format !== undefined) {
    const format = record(chat.response_format, LLMErrorCode.INVALID_REQUEST);
    if (format.type === 'json_schema') {
      const definition = record(format.json_schema, LLMErrorCode.INVALID_REQUEST);
      body.text = { format: { ...definition, type: 'json_schema' } };
    } else if (format.type === 'json_object' || format.type === 'text') {
      body.text = { format: { type: format.type } };
    } else {
      throw invalid(LLMErrorCode.INVALID_REQUEST);
    }
  }
  if (chat.reasoning_effort !== undefined) {
    body.reasoning = { effort: chat.reasoning_effort };
  }
  const cap = chat.max_completion_tokens ?? chat.max_tokens;
  if (cap !== undefined) body.max_output_tokens = cap;
  if (chat.temperature !== undefined) body.temperature = chat.temperature;

  // Chat Completions' seed has no Responses equivalent.
  return body;
}

type PendingTool = {
  index: number;
  outputIndex: number;
  callId: string;
  name: string;
  arguments: string;
};

function deltaEvent(delta: Record<string, unknown>): OpenAIStreamEvent {
  return { choices: [{ index: 0, delta }] };
}

/** Adapt Responses events before the shared strict model, usage and budget checks. */
export class OpenAIResponsesProtocol {
  private responseId?: string;
  private text = '';
  private readonly tools = new Map<string, PendingTool>();

  constructor(private readonly model: string) {}

  consume(event: OpenAIStreamEvent): OpenAIStreamEvent[] {
    if (event === '[DONE]') throw invalid();

    switch (event.type) {
      case 'response.created':
      case 'response.queued':
      case 'response.in_progress': {
        const response = record(event.response);
        this.identify(response);
        return [{ model: response.model, choices: [] }];
      }

      case 'response.output_text.delta':
        this.requireResponse();
        if (typeof event.delta !== 'string') throw invalid();
        this.text += event.delta;
        return [deltaEvent({ content: event.delta })];

      case 'response.output_item.added': {
        this.requireResponse();
        const item = record(event.item);
        if (item.type !== 'function_call') return [];

        const itemId = nonEmptyString(item.id);
        const callId = nonEmptyString(item.call_id);
        const name = nonEmptyString(item.name);
        const outputIndex = event.output_index;
        if (
          this.tools.has(itemId) ||
          typeof outputIndex !== 'number' ||
          !Number.isSafeInteger(outputIndex) ||
          outputIndex < 0 ||
          typeof item.arguments !== 'string'
        ) {
          throw invalid();
        }
        const tool = {
          index: this.tools.size,
          outputIndex,
          callId,
          name,
          arguments: item.arguments,
        };
        this.tools.set(itemId, tool);
        return [
          deltaEvent({
            tool_calls: [{ index: tool.index, id: callId, function: { name, arguments: tool.arguments } }],
          }),
        ];
      }

      case 'response.function_call_arguments.delta': {
        this.requireResponse();
        const tool = this.tools.get(nonEmptyString(event.item_id));
        if (!tool || tool.outputIndex !== event.output_index || typeof event.delta !== 'string') {
          throw invalid();
        }
        tool.arguments += event.delta;
        return [
          deltaEvent({ tool_calls: [{ index: tool.index, function: { arguments: event.delta } }] }),
        ];
      }

      case 'response.completed':
        return this.complete(record(event.response));

      case 'response.refusal.delta':
      case 'response.refusal.done':
        throw invalid(LLMErrorCode.CONTENT_FILTER);

      case 'response.failed':
      case 'response.incomplete':
      case 'error':
        throw invalid();

      default:
        // Item and argument completion echo data already received in deltas.
        return [];
    }
  }

  private identify(response: Record<string, unknown>): void {
    if (response.model !== this.model) throw invalid(LLMErrorCode.MODEL_MISMATCH);
    const responseId = nonEmptyString(response.id);
    if (this.responseId && this.responseId !== responseId) throw invalid();
    this.responseId = responseId;
  }

  private requireResponse(): void {
    if (!this.responseId) throw invalid();
  }

  private complete(response: Record<string, unknown>): OpenAIStreamEvent[] {
    this.requireResponse();
    this.identify(response);
    if (
      response.status !== 'completed' ||
      response.error != null ||
      response.incomplete_details != null ||
      !Array.isArray(response.output)
    ) {
      throw invalid();
    }

    let text = '';
    const closedTools = new Set<string>();
    for (const raw of response.output) {
      const item = record(raw);
      if (item.type === 'reasoning') continue;
      if (item.type === 'message') {
        if (item.role !== 'assistant' || !Array.isArray(item.content)) throw invalid();
        for (const rawPart of item.content) {
          const part = record(rawPart);
          if (part.type === 'refusal') throw invalid(LLMErrorCode.CONTENT_FILTER);
          if (part.type !== 'output_text' || typeof part.text !== 'string') throw invalid();
          text += part.text;
        }
      } else if (item.type === 'function_call') {
        const id = nonEmptyString(item.id);
        const tool = this.tools.get(id);
        if (
          !tool ||
          closedTools.has(id) ||
          item.call_id !== tool.callId ||
          item.name !== tool.name ||
          item.arguments !== tool.arguments
        ) {
          throw invalid();
        }
        closedTools.add(id);
      } else {
        throw invalid();
      }
    }
    if (text !== this.text || closedTools.size !== this.tools.size) throw invalid();

    const usage = record(response.usage);
    return [
      {
        model: response.model,
        choices: [
          {
            index: 0,
            delta: {},
            finish_reason: this.tools.size ? 'tool_calls' : 'stop',
          },
        ],
        usage: {
          prompt_tokens: usage.input_tokens,
          completion_tokens: usage.output_tokens,
          total_tokens: usage.total_tokens,
        },
      },
      '[DONE]',
    ];
  }
}
