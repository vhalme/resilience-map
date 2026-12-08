# ADR 0013: An interface organised by the ad's three questions, text before graphics

Date: 2026-12-08 · Status: accepted (Vova, 2026-11-27; recorded 2026-12-08)

## Context
The users are policy analysts who must defend every figure in a briefing, often printed,
and some use assistive technology (public-sector software must meet WCAG 2.1 AA). A shock
travels along supply links and material steps, not through space, so a map would mislead.

## Decision
- **Screens by question:** Overview (real EU imports, concentration), Supply network (who
  depends, through how many steps), Scenario (when it hits, who recovers, how big),
  Ask the owners (confidential totals), Alerts (events from news). Assumptions sit at the
  top of every scenario.
- **Every number is a Quantity on screen:** central value, range, confidence and basis
  always visible; a synthetic marking that cannot be missed; evidence one click away.
- **Text before graphics:** flows as lists of bars with their values as text instead of a
  Sankey diagram; the imports chart has a table view, and the scenario charts a text
  alternative for the selected week, whose values the flow lists also show as text; state
  is never shown by colour alone. (Table views for the scenario charts are a gap.)
- **Hand-written SVG and CSS**, no chart or graph library: full control of accessibility
  and of what the marks mean; semantic HTML; keyboard paths through every view; axe in
  every e2e test.
- **No map:** the network is laid out by material stage and role (other countries'
  markets, the focus country's market, its sites), not by geography or path length.

## Consequences
- Screens are plainer than a dashboard product, and stay readable printed and with a
  screen reader.
- A Sankey diagram, scenario overlays and a briefing export remain later options (SPEC 7).

## Alternatives
- A charting library (ECharts) and a graph library (Cytoscape.js): faster to draw, harder
  to make accessible and to keep every mark honest about its uncertainty.
