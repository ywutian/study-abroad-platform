import { readFileSync } from 'node:fs';

// Credentials stay in process memory; output contains only bounded check results.
const key = process.env.RELAY_API_KEY || readFileSync(process.env.RELAY_API_KEY_FILE, 'utf8').trim();
const base = (process.env.RELAY_BASE_URL || 'https://claude-relay.liziqiao.com/openai/v1').replace(/\/$/, '');
const model = process.env.RELAY_MODEL || 'gpt-5.4';
async function request(path, body) {
  const response = await fetch(`${base}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  return response;
}
async function chat(extra) {
  const response = await request('chat/completions', {
    model, stream: true, max_completion_tokens: 512, reasoning_effort: 'none',
    stream_options: { include_usage: true },
    messages: [{ role: 'user', content: 'Return a JSON object with ok set to true.' }], ...extra,
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '', content = '', tools = '', ended = false;
  while (true) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    const lines = pending.split('\n'); pending = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') { ended = true; continue; }
      const frame = JSON.parse(data);
      if (frame.error) throw new Error('SSE_ERROR');
      const delta = frame.choices?.[0]?.delta;
      content += delta?.content || '';
      for (const call of delta?.tool_calls || []) tools += call.function?.arguments || '';
    }
    if (done) break;
  }
  if (!ended) throw new Error('INCOMPLETE_STREAM');
  return { content, tools };
}
const checks = [
  ['structured-stream', async () => {
    const { content } = await chat({ response_format: { type: 'json_object' } });
    if (JSON.parse(content).ok !== true) throw new Error('INVALID_JSON_RESULT');
  }],
  ['tool-stream', async () => {
    const { tools } = await chat({
      messages: [{ role: 'user', content: 'Call confirm with ok true.' }],
      tools: [{ type: 'function', function: { name: 'confirm', parameters: {
        type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false,
      } } }], tool_choice: { type: 'function', function: { name: 'confirm' } },
    });
    if (JSON.parse(tools).ok !== true) throw new Error('INVALID_TOOL_RESULT');
  }],
];
if (process.env.RELAY_CHECK_EMBEDDINGS === 'true') checks.push(['embedding', async () => {
  const data = await (await request('embeddings', { model: 'text-embedding-3-small', input: 'Synthetic connection check.' })).json();
  const vector = data.data?.[0]?.embedding;
  if (!Array.isArray(vector) || vector.length !== 1536 || !vector.every(Number.isFinite)) throw new Error('INVALID_EMBEDDING');
}]);
for (const [check, run] of checks) {
  try { await run(); console.log(JSON.stringify({ check, model, passed: true })); }
  catch (error) {
    const code = /^HTTP_\d+$|^[A-Z_]+$/.test(error.message) ? error.message : 'INVALID_PROVIDER_RESPONSE';
    console.log(JSON.stringify({ check, model, passed: false, code })); process.exitCode = 1;
  }
}
