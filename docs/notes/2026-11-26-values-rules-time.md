# Design study: how values are derived, rules, time, and the user's flow

Study notes from a working session on 2026-11-26. **These are not the spec.** They explain
the reasoning behind the data model. Anything adopted goes into `docs/SPEC.md` or an ADR
after Vova's review. Every number below is invented for illustration.

## 1. Observations, not facts

The graph never stores facts. It stores **observations**, each with a source, and every value
and edge is inferred from them, with a confidence. The low-confidence parts show where better
data is needed. There are three kinds of observation:

- **Edges, meaning interactions.** P1 shipped 32 t of gallium to C1 in October.
- **Nodes, meaning properties.** Site P1 can make 120 t a month. C1 holds three weeks of stock.
- **Identity.** "C1 Industries GmbH, customer 4711" in an ERP is the same company as "C1 AG"
  in a news article.

Observations are immutable. A newer number is just another row.

## 2. The graph

- Nodes: company, site, material.
- Edges are directed:
  - company to site (owns);
  - site to material (produces, consumes);
  - **supply edge** from site to site, one per material, in the direction the material moves.
  - When only the companies are known, a supply edge is stored company to company, with a
    level field saying so.
- Several edges between the same pair are normal (a multigraph). Cycles are normal too, so
  every traversal has cycle detection or a depth cap.
- Traversal:
  - downstream, along the arrows, for exposure;
  - upstream, against them, for dependency ("how many tiers up is the single point of
    failure?").

Three things that must not be confused:

| Thing | Where it lives | Meaning |
|---|---|---|
| Actual edge | stored, observed or inferred | how much P **does** supply to C today |
| Free capacity | stored on the producing node | what P has left over, for anyone |
| Potential edge | only inside a scenario | who **could** step in for whom, from when |

## 3. A worked edge: P1 supplies gallium to C1

### Observations

| id | about | field | value | source | period | trust |
|---|---|---|---|---|---|---|
| o1 | P1 to C1, gallium | exists | yes | news article | 2026-03 | 0.3 |
| o2 | P1 to C1, gallium | volume / month | 40 t | customs data split by known buyers | 2025-Q4 | 0.6 |
| o3 | P1 to C1, gallium | volume / month | 32 t | C1's ERP, goods received | 2026-10 | 0.95 |
| o4 | P1 to C1, gallium | volume / month | 30 t | C1's ERP, goods received | 2026-09 | 0.95 |

ERP data can come from either side of the edge: the supplier's sales, or the consumer's goods
received. Each is a separate observation of the same edge. Two sides that agree raise the
confidence. An ERP record has to be matched to the graph first (entity resolution), and the
match carries its own confidence.

### Volume rule, version 3

1. **Freshness.** The weight halves every six months of age. That gives o2 0.25, o3 0.89 and o4 0.79.
2. **Weight** = trust × freshness. That gives o2 0.15, o3 0.85 and o4 0.75.
3. **Combine.** The ERP months dominate, giving a central value of about 31 t. The range is
   30-34 t, widened a little toward o2.
4. **Existence.** o3 and o4 prove the edge, so it is marked **observed**, not inferred.

### Confidence, one defensible rule

- **Start from the best evidence:** max weight = 0.85.
- **Corroboration:** each agreeing observation closes part of the remaining gap. Here
  0.85 + (1 - 0.85) × 0.75 × 0.3 = 0.884.
- **Conflict:** observations outside the range pull confidence down, by weight × distance × a
  factor. Here o2 gives 0.15 × 0.25 × 0.5 = 0.019, so the result is **about 0.87**.
- The factors (0.3, 0.5) and the source trust scores are **versioned parameters**. Calibrate
  them against outcomes: edges rated 0.85 should turn out right about 85% of the time.
- The analyst must be able to read why a confidence is what it is.

### The stored edge row

| field | value |
|---|---|
| edge | P1 to C1 |
| material | gallium |
| volume / month | 30-34 t (central 31) |
| confidence | 0.87 |
| status | observed |
| based on | o2, o3, o4 |
| rule | volume v3 |
| valid from / to | 2026-11 to open |
| computed | 2026-11-26 |

### Node values derived from edges

- **Committed output** of P1 = sum of its outgoing volumes. For example, 30-34 t + 50-60 t = 80-94 t.
- **Free capacity** = capacity minus committed output, in interval arithmetic: low = capacity
  low minus committed high. With a capacity of 110-120 t, that is 16-40 t.
- **C1's dependency share** on P1 = edge volume ÷ C1's total inflow. For example, 31 ÷ 40 ≈ 78%.
- A derived value's confidence is capped by its weakest input.

### Recalculation

- **New observation** (C1's November ERP figure, 28 t): re-run the rule for that one field,
  then recompute only its dependents through a dependency index. That is P1's committed output
  and free capacity, and C1's dependency share. Nothing else changes.
- **Rule change** (v3 to v4): batch recompute everything the rule covers. Keep the v3 results.
- **Scenario:** an overlay on the stored values, never a change to them (section 6).

## 4. Rule families

**Values**
- **Value rules**, one per field (section 5).
- **Freshness rules**, one per field. Capacity goes stale slowly, perhaps a half-life of two
  years. Stock goes stale fast, perhaps weeks.
- **Source trust:** a starting trust per source type, adjusted by track record. A source
  that keeps being contradicted loses trust.

**Graph shape**
- **Entity resolution:** VAT number, LEI, address and name similarity. Each match has a
  confidence, and merges can be undone.
- **Edge inference:** create edges nobody reported. Example: customs data shows 200 t going
  from DE to AT, and three AT sites use gallium. That gives three candidate edges, split by
  site size, all marked inferred.
- **Disaggregation:** split company-level or country-level numbers down to sites, for
  example by capacity share.
- **Normalisation:** units, and mapping customs commodity codes to materials.

**Substitution**
- **Equivalence:** which materials and grades can replace which.
- **Qualification time:** in aerospace and defence a substitute may need months of
  certification. That often matters more than capacity.
- **Ramp-up curves:** how fast free capacity actually becomes available.

**Consistency checks**
- A site cannot ship more than its capacity.
- Inflow should roughly match consumption.
- No supply after a closure date.
- A violation flags the values involved and lowers their confidence. It never silently fixes
  anything.

**Policy**
- **Review and override:** AI judgements, low confidence, large jumps and consistency
  violations go to a human. An analyst correction is stored as one more observation (source:
  analyst, with a reason).
- **Access and aggregation:** owners' raw data is never shown. Results are shown only when
  aggregated over at least *k* companies. Named detail is shown only with a legal basis.

## 5. Value rules by field

### Strategies

| Strategy | What it does | Fits when |
|---|---|---|
| Dominant source | Best-weighted observation sets the value; others widen the range | One source is clearly better |
| Weighted mean | Average by weight; range from the spread | Several comparable sources |
| Latest wins | Newest trusted observation replaces the rest | The value really changes (stock) |
| Smoothed series | Rolling average or trend | Fluctuating flows |
| Conservative bound | Pessimistic end | Overstating would mislead in a crisis |
| Interval intersection | Overlap of sources' ranges; no overlap is a conflict | Sources give bounds |
| Sum of parts vs total | Reconcile site figures with the company total | Both levels reported |

### Per field

| Field | Rule | Why |
|---|---|---|
| Edge volume | Smoothed series, dominant source | Deliveries vary; we need the expected flow |
| Site capacity | Dominant source, slow decay, conservative in scenarios | Announcements overstate it |
| Free capacity | Derived; show the pessimistic end first | Promising capacity that isn't there is the worst error |
| Stock | Latest wins, fast decay | Old stock figures are nearly worthless |
| Consumption | Smoothed series, checked against inflow | A mismatch is a consistency flag |
| Ramp-up time | Longest credible estimate | Optimism makes the gap look shorter |
| Edge existence | Evidence counting; decays without recent observations | Relationships end quietly |

### Principles

- **Choose the rule by the cost of being wrong, not only by accuracy.**
- **Rules are code: versioned, each with test cases.** Examples: two agreeing ERP months, one
  old outlier, a conflict. Agents may write rules; the tests decide whether they ship.

## 6. Time

Time enters the model in three ways.

1. **Observations cover periods.** Each observation records the period it describes and when
   it was received. This bitemporal storage keeps two questions separate: "What was true in
   October?" and "What did we know on 15 October?". Briefings can then be reproduced.
2. **Derived values form time series.** There is one row per edge per period, with valid-from
   and valid-to dates and the rule version. A **baseline** gives the expected future flow if
   nothing happens: recent months, perhaps seasonality, and a range.
3. **Scenarios step forward week by week.**
   - Stock next week = stock + inflow - consumption.
   - The failed supply drops to 0 for the event's duration, which is a parameter.
   - Substitutes ramp up along their curves.
   - The shortfall is what is still missing once stock runs out.

   The result is a **gap curve**: when the gap hits, how deep it goes, and when it closes.

Forecasting beyond a simple baseline is a data-science decision. The engineering job is to
make the forecast model replaceable and testable, and to carry its uncertainty through to
the screen.

**Storage**
- Observations: a period start and end, plus the date received.
- Derived values: rows per period, with validity dates and the rule version.
- Scenario results: weekly series per site, saved with the scenario's assumptions.
- Postgres holds this at national scale. DuckDB handles bulk time-series analysis.

## 7. The simulation

1. **Exposure** propagates a loss downstream.
   - The failed site's outgoing edges go to 0.
   - Each consumer's shortfall per material is its lost inflow. Days of cover = stock ÷
     consumption.
   - A site's output is capped by its scarcest input that cannot be substituted (Leontief
     style). The output loss then travels on to its customers.
   - The tier is the step count.
2. **Substitution** is an allocation problem.
   - Candidates are sites making the same or an equivalent material, with free capacity,
     available over time along a ramp-up curve.
   - Allocate by min-cost flow or a small linear programme. Cost is lead time and distance.
     Priority goes to critical consumers first.
   - Output, per consumer: who covers it, from when, and the gap left.
3. **Uncertainty:** run with low and high bounds, or sample edge values weighted by
   confidence (Monte Carlo). Show a band (P10-P90), never one number.
4. **Recalculation:** a scenario is an overlay on a versioned base graph.
   - Only the affected set is recomputed: the downstream reachable subgraph plus the
     producers of the same material.
   - Full recompute at national scale takes seconds. Incremental recompute is a later
     optimisation.
5. **Stack:**
   - Postgres holds the graph; a recursive CTE with a cycle check finds the affected set.
   - The subgraph is simulated in memory in the service.
   - An LP solver (HiGHS or OR-Tools) does the allocation.

## 8. The user's flow (illustrative)

**User:** Anna, an analyst in a ministry's supply-security unit. She must brief the minister
quickly, with numbers she can defend.

1. **Alert.** "Fire at P1, confirmed by 3 sources. P1 is in your critical-materials watch
   list: gallium. 4 national sites depend on it." One click opens a scenario.
2. **Assumptions.** "P1 offline 4-8 weeks." These are editable, and visible at the top of
   every screen.
3. **Who is exposed.** A map and a ranked list: site, sector, dependency share, stock cover,
   steps from P1.
   - Every number shows its confidence and opens to its observations.
   - Inferred edges are marked as inferred.
4. **When it hurts.** The gap curve: it starts in week 2-3 and is deepest in weeks 4-6, at
   25-40 t a month, with a band.
5. **Who can step in.** Candidates with free capacity, availability date and notes. Example:
   R needs qualification at a defence site.
   - The app suggests an allocation, and the gap curve updates.
   - She changes the priority to defence and health first, and it recalculates in seconds.
6. **Where the map is weak.** Inferred edges and unknown stock are listed. She sends
   structured questions to the companies.
   - The answers return as observations, under the access rules.
   - The scenario updates.
7. **Briefing.** A one-page export: assumptions, exposed sectors, timing, substitutes and
   options, with the range and source of every number. The scenario is saved and versioned.
8. **Afterwards.** The scenario stays live. She is notified when new observations change it:
   "gap shrank, now 0-5 t in week 5".

**In quiet times** the same tool does preparedness. Which critical materials depend on a
single plant? Where are we blind?

**Design starts from Anna's decision:** numbers with ranges and sources, visible assumptions
and reproducible scenarios are what shape the data model above.

## 9. Interface: the weather-map metaphor

The metaphor is a weather forecast. The main view is a map you can move through time, not a
network diagram.

**What carries over**

- **Timeline ruler** with "now" in the middle. The left side is the observed past. The right
  side is the forecast or scenario. Dragging the ruler moves every view on the screen.
- **Past and future look different.** The past is drawn solid. The future is a band that
  widens with distance, like a hurricane cone.
- **Colour shows state.** Example: days of stock cover, green above 8 weeks, amber 2-8, red
  under 2. Scrubbing forward in a scenario shows red spreading outward from the failed site.
- **Scenarios compare side by side**, like weather models. For example "P1 down 4 weeks"
  against "8 weeks", or "with Q stepping in" against "without".

**What changes**

- **The main view is geographic.** A full national network drawn as nodes and links is
  unreadable. Weather maps work because the map is familiar. So: sites as points, flows as
  lines, coloured by state, moving with the timeline.
- **The network graph is a drill-down.** Click a site to see its neighbourhood, one to three
  steps out, laid out by step. At that size the graph is readable and "how many steps away" is
  visible.
- **The numbers sit beside the map.** A ranked list shows who is exposed and when. The gap
  curve sits on the same timeline, so scrubbing moves both.

**Domain details**

1. **Two pasts.** "What was true then" differs from "what we knew then" (bitemporal data,
   section 6). An *as known then / as known now* toggle shows the difference, and it answers
   "why were we told 40% in March?".
2. **Show uncertainty as well as state.** Low-confidence nodes and edges are drawn faded or
   hatched. A red based on guesses must look different from a red backed by ERP data.
3. **Never rely on colour alone.** Add icons and labels, so the views work for colour-blind
   users and in a black-and-white printed briefing (WCAG).

**Screen sketch**

```
+-----------------------------------------------+------------------------+
|  MAP: sites coloured by stock cover,          |  EXPOSED (ranked)      |
|  faded where confidence is low,               |  C1 Villach  78%  2-3w |
|  flows as lines; click a site -> 1-3 step     |  C4 Graz     40%  5-7w |
|  neighbourhood graph                          |  ...                   |
+-----------------------------------------------+------------------------+
|  GAP CURVE: shortfall t/month, band = P10-P90, with and without        |
|  substitutes                                                           |
+------------------------------------------------------------------------+
|  <---- observed ----|NOW|---- scenario (widening band) ---->  [as known|
|  Sep   Oct   Nov    |   |  w1   w2   w3   w4   w5   w6        then/now]|
+------------------------------------------------------------------------+
```
