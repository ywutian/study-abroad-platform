import type { LLMChatRequest, LLMMessage } from './llm-provider.types';

/**
 * Convert provider-neutral messages to OpenAI format.
 * Handles strict ordering: assistant(tool_calls) -> tool -> tool -> ...
 */
export function toOpenAIMessages(
  request: LLMChatRequest,
): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [
    { role: 'system', content: request.systemPrompt },
  ];

  // Pre-index tool messages by toolCallId
  const toolMsgByCallId = new Map<string, LLMMessage>();
  for (const msg of request.messages) {
    if (msg.role === 'tool' && msg.toolCallId) {
      toolMsgByCallId.set(msg.toolCallId, msg);
    }
  }

  for (const msg of request.messages) {
    if (msg.role === 'user') {
      result.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'assistant') {
      if (msg.toolCalls?.length) {
        result.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        });
        // Immediately append corresponding tool results
        for (const tc of msg.toolCalls) {
          const toolMsg = toolMsgByCallId.get(tc.id);
          if (toolMsg) {
            result.push({
              role: 'tool',
              content: toolMsg.content,
              tool_call_id: tc.id,
            });
          }
        }
      } else {
        result.push({ role: 'assistant', content: msg.content });
      }
    }
    // Standalone tool messages are already appended above
  }

  return result;
}
