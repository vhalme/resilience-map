import Anthropic from '@anthropic-ai/sdk';
import { httpApi } from '../api.ts';
import type { CreateMessage } from './agent.ts';
import { mcpTools } from './tools.ts';

/**
 * Live wiring for the agent: the Anthropic API (ANTHROPIC_API_KEY or an `ant auth login`
 * profile), and the MCP tools against the API as a demo analyst through the demo-only
 * `eval-analysts` client (ADR 0024). Local and CI evaluation only.
 */
export async function analystToken(user = 'ana'): Promise<string> {
  const issuer = process.env.OIDC_ISSUER ?? 'http://localhost:8180/realms/resmap';
  const res = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'eval-analysts',
      client_secret: process.env.EVAL_ANALYSTS_SECRET ?? 'eval-analysts-local-secret',
      username: user,
      password: `${user}-local`,
      scope: 'openid',
    }),
  });
  if (!res.ok) throw new Error(`sign-in as ${user} refused (${res.status})`);
  return ((await res.json()) as { access_token: string }).access_token;
}

export async function liveWiring() {
  const client = new Anthropic();
  const token = await analystToken();
  const tools = await mcpTools(
    httpApi({
      baseUrl: process.env.RESMAP_API_URL ?? 'http://localhost:3000',
      token: () => Promise.resolve(token),
    }),
  );
  const create: CreateMessage = (params) => client.beta.messages.create(params);
  return { create, tools };
}
