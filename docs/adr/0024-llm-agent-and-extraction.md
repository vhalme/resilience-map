# ADR 0024: The analyst agent, its tools, and news extraction

Date: 2026-12-08 · Status: accepted (Vova, 2026-12-08)

## Context
SPEC C7 asks for an analyst agent that answers questions like "If China stops gallium
exports, which EU sectors are hit first and who can cover the gap?" through tools, citing
the provenance of every number; SPEC C6 asks for alerts extracted from public news by an
LLM. Both must be checked the way the ad asks: "an evaluation set for any LLM extraction,
run as a test". The product shows ministries figures they act on, so an agent that invents
a number is the failure that matters most.

## Decisions

1. **Model: Claude Sonnet 5.5 (`claude-sonnet-5-5`)** for the agent (effort `high`: it plans
   several tool calls) and for extraction (effort `low`: a short structured task).
   *Revised 2026-12-08 (Vova):* first Claude Opus 5.5; Sonnet 5.5 is built for tool-using
   agent work at half the price, so the eval budget goes twice as far. The model is one
   setting (`RESMAP_AGENT_MODEL`), so the eval can compare Opus on the same questions if
   Sonnet falls short. The API's server-side refusal fallback is on (`fallbacks:
   "default"`), so a declined request is re-run on another model instead of failing.

2. **An MCP server, `apps/mcp`,** with the official MCP TypeScript SDK over stdio. Four
   read-only tools: exposure for a product, run a scenario, list substitutes, a request's
   aggregate; each takes an optional as-of date and returns the API's Quantities with their
   provenance. Every call goes through the API with the analyst's own token (a public
   Keycloak client, loopback login with PKCE, as the owner client), so it is authorised
   and audited as that user. No tool reads owner answers or writes anything: those tools do
   not exist (SPEC C7). The same server works from any MCP client (Claude Desktop, Claude
   Code).

3. **The agent loop runs in our process,** on the Messages API with the Anthropic
   TypeScript SDK, connected to the MCP server as an MCP client. *Revised in the build:* a
   short loop of our own instead of the SDK's tool runner (beta), because the citation
   check and its one retry sit inside the loop, and the replay tests record and replay at
   exactly its two boundaries (the model call, the tool call). *Rejected for now:*
   Managed Agents, Anthropic's default for agents. Its tools would have to reach our API
   over the internet, and our calls must carry each analyst's own identity.

4. **"Every number is cited" is checked by code.** The agent answers in a fixed structure:
   its text and a list of claims, each naming the tool call and the field its number came
   from. A deterministic checker confirms that every number in the text is one of the
   claims and that each claim matches the tool result it names. An answer that fails is
   sent back once with the checker's findings, then refused rather than shown.

5. **Evals at two levels.** On every PR, free and deterministic: recorded model responses
   replayed against the real tools and the checkers (the harness, the parsing and the
   citation check). Live, against the API: 10+ agent questions with expected tool calls and
   facts, about 20 news items for extraction, each with a pass threshold; run on main or
   nightly, not per PR, with the API key as a CI secret and the cost of a run measured and
   recorded.

6. **News: official European Commission press releases** (reuse under CC BY 4.0, to be
   confirmed and recorded in DATA-SOURCES.md before use) as the live source. The eval set:
   hand-written items modelled on real kinds of event (an export licence regime, a plant
   outage, a capacity announcement), flagged synthetic, plus a few real press releases.
   Each extraction is stored as an observation with basis `inferred` and a confidence
   score; the item it came from is its source.

   *Refined (Vova, 2026-12-08):* the agent eval's expected facts are worked out at eval
   time from the tools themselves, not written down, so the eval tests faithfulness to the
   loaded data and survives new Comext months.
   *First live result (2026-12-08):* Sonnet 5.5 passed 10 of 11 questions at $0.82 a run;
   every failure on the way was a citation slip that the check caught or a defect in the
   checker or grader, never a wrong figure shown to the user.

## Consequences
- The agent can only say what the tools returned, and the check is code, not a prompt.
- The MCP server is useful on its own: any MCP client gets audited, provenance-carrying
  tools.
- Live evals cost money per run; the deterministic tier keeps PRs free and fast.

## Alternatives
- An LLM judge for citations: flexible, but it can be wrong in the same way as the agent;
  numbers can be checked exactly.
- Letting the agent call the API directly without MCP: one fewer layer, but no reusable,
  separately testable tool surface.
