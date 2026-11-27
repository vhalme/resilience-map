# Data sources

Rule: public sources only, within their licence; record licence and attribution here
before ingesting. Prefer official bulk downloads and documented APIs. No scraping where
terms forbid it; no paid or login-only data.

Status key: **checked** (licence read), **to check**.

| Source | What for | Access | Licence | Status |
|---|---|---|---|---|
| CEPII **BACI** | Reconciled bilateral trade by HS6, all countries, by year (value, quantity) | Bulk download, cepii.fr | **Etalab Open Licence 2.0**: any use incl. commercial, credit the source. Cite: Gaulier & Zignago (2010), BACI, CEPII WP 2010-23 | checked (2026-11-07) |
| Eurostat **Comext** | EU trade by CN8, monthly, partner detail | Bulk download / API, ec.europa.eu/eurostat | Eurostat reuse policy (free reuse with attribution, as far as known) | to check |
| Eurostat **PRODCOM** | EU production by product | Bulk / API | Eurostat reuse policy | to check |
| **USGS** Mineral Commodity Summaries (gallium) | World primary gallium production and capacity by country; notes on trade restrictions | PDF / data release, usgs.gov | US government work, public domain (verify the specific release) | to check |
| **JRC RMIS** | EU raw-material profiles, supply-chain views for gallium | rmis.jrc.ec.europa.eu | Commission reuse policy (verify; some views need login, skip those) | to check |
| EU **CRM list** (CRMA annexes) | Gallium's status (critical / strategic) | EUR-Lex | EU legal texts, free reuse | to check |
| NATO list of defence-critical raw materials | Context for the scenario | nato.int | Public statement; cite, don't redistribute | to check |
| UN **Comtrade** | Alternative trade source | Free API, 500 calls/day | Usable in analytic applications; restrictions on re-dissemination of raw data. **Prefer BACI** to avoid the question | checked, avoid |
| Official news / press releases (e.g. MOFCOM, Commission) | C6 alerts, event dating | Official sites / RSS | Usually free to cite; check per site | to check |

## Product codes to verify before ingesting

Do not trust these until checked against the WCO HS 2022 nomenclature and EU CN/TARIC:

- Gallium, unwrought / powders / waste and scrap: HS 8112.92 (US HTS 8112.92.10 is
  "unwrought gallium"; confirm the HS 2022 six-digit scope, which may group several
  metals, and the CN8 split in the EU).
- Gallium arsenide / doped wafers: candidate HS 3818.
- LEDs: candidate HS 8541.41; other semiconductor devices: 8541.x; integrated circuits:
  8542.x.

Note: some HS6 codes group gallium with other metals; if so, use CN8 (Comext) for the EU
view and say so on screen, or mark country-level figures as `derived` with the method.

## Facts to verify before quoting in the UI or interview

- China's 2023 export controls on gallium: date in force, scope (licensing vs ban), later
  changes (e.g. late-2024 measures toward the US).
- China's share of world primary gallium production (USGS).
- Which countries have primary or refined gallium capacity outside China, and recent
  restarts or announcements (cite each).

## Attribution footer (UI)

"Trade data: CEPII BACI (Etalab 2.0). Production: USGS [release]. EU data: Eurostat. Some
values are inferred or synthetic and are marked as such."
