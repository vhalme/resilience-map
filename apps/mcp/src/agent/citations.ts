/**
 * The citation check (SPEC C7, ADR 0024 decision 4): every number the agent writes must
 * come from a tool result it names. Code, not a prompt, decides.
 *
 * The answer's text marks citations as [1], [2], ... Each marker points at a claim: a tool
 * call and a path into that call's result (a Quantity or a plain number). Every number
 * written since the previous marker must be one of the values found there: the number
 * itself, or a Quantity's p10 / p50 / p90, as written or as a percentage (×100), at the
 * precision written. Numbers taken from the question, and years, need no citation.
 */

export interface Claim {
  /** the marker number in the text: [1] is id 1 */
  id: number;
  /** the tool call (tool_use id) whose result holds the value */
  tool_call_id: string;
  /** where in that result: e.g. sites[0].time_to_survive, top.share, hhi */
  path: string;
}

export interface Answer {
  text: string;
  claims: Claim[];
}

export type ToolOutputs = ReadonlyMap<string, unknown>;

export interface Finding {
  kind:
    | 'uncited_number'
    | 'marker_without_number'
    | 'unknown_claim'
    | 'unknown_call'
    | 'bad_path'
    | 'value_mismatch';
  detail: string;
}

/** A path like sites[0].time_to_survive or gaps[1].peak_short */
export function resolve(root: unknown, path: string): unknown {
  let node = root;
  for (const part of path.match(/[^.[\]]+/g) ?? []) {
    if (node === null || typeof node !== 'object') return undefined;
    node = /^\d+$/.test(part)
      ? (node as unknown[])[Number(part)]
      : (node as Record<string, unknown>)[part];
  }
  return node;
}

/** The values a number may be read as at a path: the number, or a Quantity's range */
function candidates(node: unknown): number[] {
  if (typeof node === 'number') return [node];
  // The API sends counts as decimal strings ("count": "3")
  if (typeof node === 'string' && /^-?\d+(\.\d+)?$/.test(node)) return [Number(node)];
  if (node && typeof node === 'object') {
    const q = node as Record<string, unknown>;
    return ['p10', 'p50', 'p90'].map((k) => q[k]).filter((v): v is number => typeof v === 'number');
  }
  return [];
}

interface Written {
  value: number;
  decimals: number;
  start: number;
  end: number;
  raw: string;
}

/** Numbers as written: 1,048 / 54.9 / 13 / 0.42 (ISO dates removed first) */
export function numbersIn(text: string): Written[] {
  const blank = (m: string) => ' '.repeat(m.length);
  const masked = text
    // ISO dates, and the numbers of a Markdown ordered list ("1. Plant A"), are not data
    .replace(/\d{4}-\d{2}(-\d{2})?(T[\d:.]+Z?)?/g, blank)
    .replace(/^(\s*)\d+[.)](?=\s)/gm, blank);
  const out: Written[] = [];
  const re = /(?<![\w.[])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\w\]]|\.\d)/g;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    const raw = m[0];
    out.push({
      value: Number(raw.replace(/,/g, '')),
      decimals: m[2] ? m[2].length - 1 : 0,
      start: m.index,
      end: m.index + raw.length,
      raw,
    });
  }
  return out;
}

/** Written at its precision, the number is the source value (or its percentage) */
export function matches(written: Written, source: number): boolean {
  const roundTo = (v: number) => Number(v.toFixed(written.decimals));
  return [source, source * 100].some(
    (s) =>
      roundTo(s) === written.value ||
      Math.abs(written.value - s) <= Math.max(Math.abs(s), 1e-9) * 0.005,
  );
}

const isYear = (w: Written) => w.decimals === 0 && w.value >= 1900 && w.value <= 2100;

export function checkCitations(answer: Answer, outputs: ToolOutputs, question: string): Finding[] {
  const findings: Finding[] = [];
  const claims = new Map(answer.claims.map((c) => [c.id, c]));
  const fromQuestion = new Set(numbersIn(question).map((n) => n.value));
  const markers = [...answer.text.matchAll(/\[(\d+)\]/g)].map((m) => ({
    id: Number(m[1]),
    at: m.index,
  }));

  // Claims themselves: the call exists and the path leads to a number or a Quantity
  for (const c of answer.claims) {
    if (!outputs.has(c.tool_call_id)) {
      findings.push({
        kind: 'unknown_call',
        detail: `[${c.id}] cites ${c.tool_call_id}, which was never called`,
      });
      continue;
    }
    if (candidates(resolve(outputs.get(c.tool_call_id), c.path)).length === 0)
      findings.push({
        kind: 'bad_path',
        detail: `[${c.id}] ${c.path} holds no number in that result`,
      });
  }
  for (const m of markers)
    if (!claims.has(m.id))
      findings.push({ kind: 'unknown_claim', detail: `[${m.id}] has no claim` });

  // A marker stands after the number it cites, never in its place ("a shortfall of [22]")
  const written = numbersIn(answer.text);
  markers.forEach((m, i) => {
    const after = i === 0 ? -1 : markers[i - 1]!.at;
    if (!written.some((n) => n.start > after && n.end <= m.at))
      findings.push({
        kind: 'marker_without_number',
        detail: `[${m.id}] cites no number: write the value before the marker`,
      });
  });

  // Every number: cited by the next marker (if it comes before the following marker's
  // text starts), or from the question, or a year
  for (const n of numbersIn(answer.text)) {
    if (isYear(n) || fromQuestion.has(n.value)) continue;
    const marker = markers.find((m) => m.at >= n.end);
    const claim = marker && claims.get(marker.id);
    if (!claim) {
      findings.push({
        kind: 'uncited_number',
        detail: `"${n.raw}" at ${n.start} is not followed by a citation`,
      });
      continue;
    }
    const values = candidates(resolve(outputs.get(claim.tool_call_id), claim.path));
    if (values.length > 0 && !values.some((v) => matches(n, v)))
      findings.push({
        kind: 'value_mismatch',
        detail: `"${n.raw}" cited as [${claim.id}] ${claim.path}, which holds ${values.join(' / ')}`,
      });
  }
  return findings;
}
