import {
  DataRequestList,
  DataRequestResponse,
  ImportsResponse,
  ImportsSeriesResponse,
  ScenarioResponse,
  type ScenarioRequestBody,
} from '@resmap/shared';

/**
 * The API, called with the analyst's own token (ADR 0024 decision 2): every call is
 * authorised for that analyst's tenant and audited as them. Only these read routes, and
 * scenario runs, are reachable from the tools; no route that changes data or requests.
 */
export interface Api {
  imports(market: string, material: string, month: string, asOf?: string): Promise<ImportsResponse>;
  latestMonth(market: string, material: string, asOf?: string): Promise<string | null>;
  runScenario(body: Partial<ScenarioRequestBody>): Promise<ScenarioResponse>;
  scenario(id: string): Promise<ScenarioResponse>;
  requests(): Promise<DataRequestList>;
  request(id: string): Promise<DataRequestResponse>;
}

type ImportsResponse = ReturnType<typeof ImportsResponse.parse>;
type ScenarioResponse = ReturnType<typeof ScenarioResponse.parse>;
type DataRequestList = ReturnType<typeof DataRequestList.parse>;
type DataRequestResponse = ReturnType<typeof DataRequestResponse.parse>;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function httpApi(p: {
  baseUrl: string;
  token: () => Promise<string>;
  fetch?: typeof fetch;
}): Api {
  const doFetch = p.fetch ?? fetch;
  async function call(path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await doFetch(new URL(path, p.baseUrl), {
      ...init,
      headers: {
        ...init.headers,
        authorization: `Bearer ${await p.token()}`,
        'content-type': 'application/json',
      },
    });
    const body: unknown = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = (body as { error?: unknown }).error;
      throw new ApiError(
        res.status,
        typeof error === 'string' ? error : `API answered ${res.status}`,
      );
    }
    return body;
  }
  const q = (params: Record<string, string | undefined>) =>
    new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => !!e[1]),
    ).toString();

  return {
    async imports(market, material, month, asOf) {
      return ImportsResponse.parse(
        await call(`/api/markets/${market}/${material}/imports?${q({ month, asOf })}`),
      );
    },
    async latestMonth(market, material, asOf) {
      const now = new Date();
      const to = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const from = `${now.getUTCFullYear() - 2}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const s = ImportsSeriesResponse.parse(
        await call(`/api/markets/${market}/${material}/imports/series?${q({ from, to, asOf })}`),
      );
      const covered = s.months.filter((m) => m.covered).map((m) => m.month);
      return covered.at(-1) ?? null;
    },
    async runScenario(body) {
      return ScenarioResponse.parse(
        await call('/api/scenarios', { method: 'POST', body: JSON.stringify(body) }),
      );
    },
    async scenario(id) {
      return ScenarioResponse.parse(await call(`/api/scenarios/${id}`));
    },
    async requests() {
      return DataRequestList.parse(await call('/api/requests'));
    },
    async request(id) {
      return DataRequestResponse.parse(await call(`/api/requests/${id}`));
    },
  };
}
