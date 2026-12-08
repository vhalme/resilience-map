import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Api } from '../api.ts';
import { registerTools } from '../tools.ts';
import type { ToolCaller, ToolSpec } from './agent.ts';

/**
 * The agent's tools: our MCP server, reached through an MCP client in the same process.
 * The protocol is the real one; only the pipe is in memory instead of stdio.
 */
export async function mcpTools(api: Api): Promise<ToolCaller & { close(): Promise<void> }> {
  const server = new McpServer({ name: 'resilience-map', version: '0.1.0' });
  registerTools(server, api);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'resmap-agent', version: '0.1.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    async list() {
      const { tools } = await client.listTools();
      return tools.map((t): ToolSpec => ({
        name: t.name,
        description: t.description ?? t.name,
        input_schema: t.inputSchema,
      }));
    },
    async call(name, input) {
      const r = await client.callTool({ name, arguments: input as Record<string, unknown> });
      const text = (r.content as { type: string; text?: string }[])
        .map((c) => c.text ?? '')
        .join('\n');
      return { isError: r.isError === true, structured: r.structuredContent ?? null, text };
    },
    close: () => client.close(),
  };
}
