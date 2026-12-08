# Demo script (about 5 minutes, then the repo)

The story: one material, gallium; one shock, China stops exporting; the ad's three
questions, then its hardest line, "data that its owners guard closely". Figures below are
from the data loaded on 2026-12-08 (Comext through September 2026); they move when the
data does.

Frame it once, at the start: *my take on the problem in your ad, on public data, with the
confidential part simulated on clearly labelled synthetic companies.*

## Before the demo (an hour ahead)

```sh
docker compose up -d --build            # the whole stack; web app on http://localhost:8088
set -a; . ./.env; set +a
pnpm ingest:monthly                     # newest 12 Comext months + the synthetic layer
(cd ingest && uv run resmap-ingest usgs && uv run resmap-ingest platform-inventory)
(cd ingest && uv run resmap-ingest news data/news-demo)   # alerts (needs ANTHROPIC_API_KEY)
```

Then prepare one confidential request, because a request closes at least an hour after
it opens:

1. Sign in at http://localhost:8088 as `ana` / `ana-local`, open **Ask the owners**.
2. Ask German sites using GaAs wafers for stock held, k = 3, deadline in 61 minutes.
3. `pnpm owners:synthetic` answers it as the three synthetic companies.
4. After the deadline, within a poll (10 s), the total appears.

Optional, to show the company side: `API_URL=http://localhost:3100 pnpm --filter
@resmap/owner-client dev`, signed in as `wafer-works` / `wafer-works-local`.

Have a terminal ready in the repo for the agent (step 6).

## The five minutes

**1. Overview (30 s): real data, every number with its source.**
EU imports of unwrought gallium (CN 8112 92 89) in September 2026: 1,048 kg; Russia 54.9%,
Taiwan 32%, Japan 11%, China 1.3%; concentration (HHI) about 4,177. Open **Evidence** on
any figure: source, period, received date, basis, confidence, range. Point at the
footer's attributions.
*Line to say:* direct Chinese imports look small; the next step shows why that misleads.

**2. Supply network (45 s): who depends, through how many steps.**
Start at Germany's gallium market, depth 2 or 3. Markets and sites look different; the
sites are hatched and labelled synthetic ("Demo ..."). Click Germany's market: inflow,
known draws, and the remainder that no known site accounts for; a flag when known draws
exceed supply. Step from gallium to GaAs wafers to RF amplifiers with the keyboard.
*Line:* real data at country level, a synthetic site layer reconciled to it (known draws
are 60% of imports); no invented links between real companies.

**3. Scenario (90 s): when it hits, how big, who can step in.**
China stops, nothing arriving, substitutes on. Run.
- Who depends: Slovakia's flow loses part of its volume, traced to China (re-exports),
  not just the direct Chinese flow.
- When: plant B and the unattributed buyers run short around week 9; plant A, the only
  site with **reported** stock (from the platform, with consent), around week 13, range
  10 to 15. The range is low and high stock runs, labelled as bounds, not probabilities.
- How big: the gap peaks around 81 kg a week with substitutes against 212 without. Japan
  and Russia ramp up from week 4 but cannot close it; only idle capacity restarting from
  week 26 does, so the gallium sites recover in week 27 (on the default 52-week horizon).
  Half a year short, even with every substitute.
- Play the timeline. The run has an address: reopen it later, it is stored and audited.
*Line:* the baseline is the last 12 months repeated, a stated assumption (ADR 0010); one
6,110 kg shipment in March 2026 drives China's share of it, and I can show you.

**4. Ask the owners (60 s): the guarded data.**
The prepared request: released total about 1,017 kg from 3 answers, marked synthetic, with
its evidence. Another request with one answer: suppressed, a count and no figure.
*Line:* each company split its answer into two random shares on its own machine, one per
aggregator, run by different operators; the ministry gets a total only if at least k
answered. It never sees who answered or what. If showing the owner client: the inbox
checks the ministry's signature and the pinned aggregator list before showing anything.

**5. Alerts (30 s): news, read by a model, checked by code.**
A ban (share 0), a 40% quota, new capacity in Kazakhstan, Taiwan's GaAs licensing with no
date (the publication date stands in, at lower confidence). Every quote is verbatim from
the item; only stated figures enter the model. **Open as scenario** on the quota: the
scenario screen arrives prefilled with China at 40%.

**6. The agent (30 s, terminal).**
```sh
RESMAP_API_URL=http://localhost:3100 pnpm --filter @resmap/mcp ask "If China stops gallium exports, which German sites run short first, and can substitutes close the gap?"
```
The answer cites every number; the sources list the tool call and field for each. *Line:*
the citation check is code, not a prompt; an answer with one invented number is sent back
once, then refused. The same tools work from Claude Desktop through MCP.

## Then the repo (the process is the point)

- `docs/posting.md`, then `docs/SPEC.md`: capabilities with acceptance criteria, ticked
  only when a test checks them.
- `docs/adr/`: 26 decisions, including what was left out and why (0010 forecasting,
  0025 snapshots, 0026 production options).
- The checks: `pnpm check` (lint, types, dependency rules, unit and database tests, the
  Kotlin build, chart and Terraform validation), the architecture test that rejects a bare
  number in any API response, the protocol test vectors, the LLM evals with their recorded
  runs.
- `git log`: small steps, each with its reasons, written with coding agents under review.

## If asked

- *Why gallium?* One material with real, isolable EU trade data (CN 8112 92 89), a real
  shock history (China's licensing since August 2023), and a clear downstream chain.
- *Why not a forecast?* ADR 0010: the questions are "what if"; the series is short and
  lumpy with a structural break; a naive stated baseline beats a weak model.
- *What would production change?* ADR 0026: DAP underneath the protocol, a TEE for the
  dominance rule; ADR 0025: snapshots once sources overlap; real owner onboarding.
