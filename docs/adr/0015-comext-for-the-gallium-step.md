# ADR 0015: Eurostat Comext CN8 for the gallium step; BACI out of Phase 1

Date: 2026-11-27 · Status: accepted

## Context
The plan used CEPII BACI (world trade by HS6, yearly) for gallium flows. Checking the codes
(DATA-SOURCES.md) showed that HS 8112.92 pools gallium with germanium, indium, niobium and
vanadium, and changed scope in HS 2022, so BACI cannot isolate gallium at all. The EU's
Combined Nomenclature can: CN 8112 92 89 "Unwrought gallium; gallium powders", in Eurostat
Comext every month since 2002. Gallium scrap is pooled in every code after 2007.
Downstream codes (wafers, devices) are not gallium-specific anywhere.

## Decision
1. **Gallium step, EU markets:** Comext CN 8112 92 89, monthly imports by EU member state
   and origin (kg and EUR), as `reported` trade edges between markets. Intra-EU imports are
   trade between EU markets.
2. **Origin production:** USGS Mineral Commodity Summaries 2026.
3. **Left out:** flows between non-EU countries (only pooled HS6 exists); gallium scrap;
   real trade data for the wafer and amplifier steps (synthetic sites, as planned).
4. **Received date** of a Comext observation = the publication time in Eurostat's
   bulk-download listing, never the archive's earlier generation time, so as-of views and
   backtests can't see data before it was public.

## Consequences
- Monthly instead of yearly data, matching monthly derived values and weekly scenarios.
- **Vintages start now.** Eurostat regenerates the whole bulk archive each month (every
  file in the listing carries the same date), so the bulk files hold only the latest
  vintage. History loaded once is one vintage; real revision history accumulates only if
  the loader runs every month. Backtests on past vintages need archived releases, which
  we don't have (SPEC C10, §7).
- Eurostat's licence excludes commercial reuse of some non-EU country data (it names
  China) and of Austrian-declared trade at CN8. Fine for a non-commercial work sample; a
  product would need this cleared (§7).
- BACI stays documented as an option for world context later.
