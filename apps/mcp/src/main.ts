import { exec } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { login, type Session } from '@resmap/native-login';
import { httpApi } from './api.ts';
import { registerTools } from './tools.ts';

/**
 * The MCP server over stdio (ADR 0024 decision 2). Every API call carries the analyst's own
 * token: RESMAP_API_TOKEN if given (tests, evals), otherwise a browser login on first use
 * (public client resmap-mcp, loopback and PKCE). Stdout is the protocol; logs go to stderr.
 */
const apiUrl = process.env.RESMAP_API_URL ?? 'http://localhost:3000';
const issuer = process.env.OIDC_ISSUER ?? 'http://localhost:8180/realms/resmap';

let session: Session | null = null;
async function token(): Promise<string> {
  if (process.env.RESMAP_API_TOKEN) return process.env.RESMAP_API_TOKEN;
  session ??= await login({
    issuer,
    clientId: 'resmap-mcp',
    openBrowser: (url) => {
      console.error(`Sign in to Resilience Map: ${url}`);
      const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
      exec(`${opener} '${url.replace(/'/g, '')}'`);
      return Promise.resolve();
    },
  });
  if (!session.claims.tenant) throw new Error('this login belongs to no tenant: analysts only');
  return session.accessToken();
}

const server = new McpServer({ name: 'resilience-map', version: '0.1.0' });
registerTools(server, httpApi({ baseUrl: apiUrl, token }));
await server.connect(new StdioServerTransport());
console.error(`resilience-map MCP server: API ${apiUrl}`);
