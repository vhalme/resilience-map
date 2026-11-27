# ADR 0004: Graph storage

Date: 2026-11-08 · Status: accepted (2026-11-27)

## Context
The supply network (SPEC §4.3) is one graph with a layer per material: markets, sites and
companies as nodes, trade / draw / output / direct edges. For one material and its
downstream steps it is small; the real product's graph is millions of sites.

What the storage must serve: append-only observations with vintages; derived values per
month and rule version; as-of views; the affected set of a shock (downstream reachable
nodes plus producers of the same materials); a site's 1-3 step neighbourhood; and a weekly
simulation with sharing rules, which is iterative arithmetic, not a query. Most of that is
versioned, time-stamped numbers with provenance. The graph part is shallow: depth is about
the number of material steps plus a few direct links.

## Options
1. PostgreSQL tables, traversal with recursive CTEs.
2. PostgreSQL as storage, the subgraph loaded into `packages/domain` and traversed in memory.
3. A graph database or extension (Apache AGE, Neo4j).

## Decision
Options 1 and 2 together:
1. **PostgreSQL is the only store**: nodes, edges, observations, derived values, forecasts,
   scenarios, audit.
2. **A recursive query with cycle detection selects the affected set** of a shock.
3. **That subgraph is loaded into memory** and traversed and simulated by pure functions in
   `packages/domain`.

## Consequences
- One database; provenance, vintages and audit stay in the same transactions as the graph.
- Traversal and simulation are pure and unit-testable, as CLAUDE.md requires.
- Two traversal paths (SQL for selection, TypeScript for simulation) must agree on cycle
  handling; both are tested on the same fixture with a cycle.
- **At product scale:** a shock's affected set stays bounded by material and region;
  observations are partitioned by material and period. If path queries become the
  bottleneck, **Apache AGE** adds Cypher inside the same PostgreSQL without a second store.
  That is the exit route.
- Rejected: a separate graph database. It pays off for deep, ad-hoc path queries over a
  loosely structured graph; ours is shallow and typed, and a second store would have to be
  kept in sync with vintages and provenance.
