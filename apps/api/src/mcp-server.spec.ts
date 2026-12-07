import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  MCP_TOOL_INPUT_SCHEMA,
  getMcpAuthErrorMessage,
  normalizeMcpArguments,
  serializeMcpToolContent,
} from './mcp-server.helpers';
import { ModerationAction } from './modules/ai-agent/security/content-moderation.service';

describe('mcp-server helpers', () => {
  it('passes top-level arguments through SDK validation and dispatch', async () => {
    const server = new McpServer({ name: 'school-tools', version: '1' });
    const client = new Client({ name: 'test-client', version: '1' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const receive = jest.fn();
    server.registerTool(
      'search_schools',
      { inputSchema: MCP_TOOL_INPUT_SCHEMA },
      (args) => {
        receive(normalizeMcpArguments(args));
        return { content: [{ type: 'text', text: 'OK' }] };
      },
    );
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({
        name: 'search_schools',
        arguments: { query: 'MIT', limit: 5 },
      });
      expect(result.content).toEqual([{ type: 'text', text: 'OK' }]);
      expect(receive).toHaveBeenCalledWith({ query: 'MIT', limit: 5 });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('normalizes undefined arguments to an empty object', () => {
    expect(normalizeMcpArguments(undefined)).toEqual({});
  });

  it('passes through top-level MCP arguments unchanged', () => {
    expect(normalizeMcpArguments({ query: 'MIT', limit: 5 })).toEqual({
      query: 'MIT',
      limit: 5,
    });
  });

  it('maps MCP auth statuses to stable messages', () => {
    expect(getMcpAuthErrorMessage('expired')).toBe('Expired MCP_API_KEY');
    expect(getMcpAuthErrorMessage('revoked')).toBe('Revoked MCP_API_KEY');
    expect(getMcpAuthErrorMessage('invalid')).toBe('Invalid MCP_API_KEY');
  });

  it('skips moderation for structured non-free-text tools', async () => {
    const moderation = {
      moderateOutput: jest.fn(),
    };

    const text = await serializeMcpToolContent(
      'search_schools',
      { success: true, result: { schools: ['MIT'] } },
      moderation,
    );

    expect(text).toContain('"schools"');
    expect(moderation.moderateOutput).not.toHaveBeenCalled();
  });

  it('returns sanitized content for moderated MCP tools', async () => {
    const moderation = {
      moderateOutput: jest.fn().mockResolvedValue({
        safe: false,
        flagged: true,
        categories: [],
        severity: 'LOW',
        action: ModerationAction.SANITIZE,
        sanitizedContent: 'sanitized',
        details: [],
      }),
    };

    const text = await serializeMcpToolContent(
      'generate_outline',
      { success: true, result: { hook: 'draft' } },
      moderation,
    );

    expect(text).toBe('sanitized');
  });

  it('blocks moderated MCP tool output when moderation requires it', async () => {
    const moderation = {
      moderateOutput: jest.fn().mockResolvedValue({
        safe: false,
        flagged: true,
        categories: [],
        severity: 'HIGH',
        action: ModerationAction.BLOCK,
        details: [],
      }),
    };

    const text = await serializeMcpToolContent(
      'create_timeline',
      { success: true, result: { timeline: [] } },
      moderation,
    );

    expect(text).toBe('Error: Tool output blocked by security check');
  });
});
