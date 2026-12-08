# Data sources

Rule: public sources only, within their licence; record licence and attribution here
before ingesting. Prefer official bulk downloads and documented APIs. No scraping where
terms forbid it; no paid or login-only data.

Status key: **checked** (licence read, date), **partly checked**, **to check**, **avoid**.
Last review: 2026-11-27 (official pages; quotes kept in the review notes below).

| Source | What for | Access | Licence and attribution | Status |
|---|---|---|---|---|
| Eurostat **Comext** | EU trade by CN8, **monthly**, reporter x partner | Bulk files `api/dissemination/files/?file=comext/COMEXT_DATA/PRODUCTS/full_v2_YYYYMM.7z`, no login (latest 202609 at review). SDMX API refuses full-dataset downloads for Comext; queries must be filtered | **CC BY 4.0** (Eurostat copyright notice). Cite "Source: Eurostat, [dataset code/DOI], [access date]" and say what was changed. **Exceptions:** no *commercial* reuse of data for non-EU/EFTA/candidate countries (the notice names the US, Japan and China), of trade declared by Switzerland/Liechtenstein, or of trade declared by **Austria at CN8**. Our reading: EU-declared imports *from* China are Eurostat's own data; not confirmed. Non-commercial use (this work sample) is unaffected | checked |
| | | **Vintages:** the listing date of every file (back to 2002) is the same, the last monthly regeneration, so the bulk files hold only the latest vintage. The loader takes that publication date as the received date (ADR 0015) | |
| Eurostat **PRODCOM** | EU production by product | Bulk / SDMX API (full download allowed) | As Comext | checked |
| CEPII **BACI** | World bilateral trade by HS6, yearly | Direct download, no login. Release 202601 (2026-01-30); HS92 ... HS22 vintages, all to 2024 | **Etalab Open Licence 2.0**: any use incl. commercial. Cite Gaulier, G. and Zignago, S. (2010), *BACI: International Trade Database at the Product-Level*, CEPII WP 2010-23 | checked |
| **USGS** Mineral Commodity Summaries 2026, gallium (E. K. Schnebele, Feb 2026) | World primary gallium production and capacity by country | PDF `pubs.usgs.gov/periodicals/mcs2026/mcs2026-gallium.pdf`; data release DOI 10.5066/P1WKQ63T | US public domain; data release marked **CC0 1.0**. Credit "U.S. Geological Survey"; cite the data release: National Minerals Information Center (2026), *MCS 2026 Data Release*, USGS | checked |
| **JRC RMIS** | EU raw-material profiles, supply-chain views | rmis.jrc.ec.europa.eu | No own terms; footer points to the Commission legal notice (CC BY 4.0 unless otherwise indicated). Material System Analysis and detailed Sankeys partly need EU Login: **skip those**. JRC Publications Repository items are "all rights reserved unless otherwise indicated": check per report | partly checked |
| EU **CRM Act**, Reg. (EU) 2024/1252 | Gallium's status | Publications Office CELLAR (`publications.europa.eu/resource/celex/32024R1252`); EUR-Lex blocks automated clients | CC BY 4.0 under Decision 2011/833/EU; credit and note changes. Gallium is in Annex I s.1 (strategic, "(f) gallium") and Annex II s.1 (critical, "(m) gallium"). Annex amendments since 2024 not checked (first review due by 2027-05-24) | checked |
| European Commission, *Study on the CRMs for the EU 2023* | EU supply shares | ec.europa.eu/docsroom/documents/54114 | Commission legal notice (CC BY 4.0 unless indicated) | partly checked |
| NATO list of defence-critical raw materials | Context for the scenario | nato.int | Public statement; cite, don't redistribute | to check |
| UN **Comtrade** | Alternative trade source | Free API, 500 calls/day | Restrictions on re-dissemination of raw data. **Prefer BACI** | avoid |
| European Commission press releases | C6 alerts: the live source and 6 eval items | ec.europa.eu/commission/presscorner | Commission legal notice (commission.europa.eu/legal-notice_en): "content owned by the EU on this website is licensed under" CC BY 4.0 "unless otherwise indicated", basis Decision 2011/833/EU; reuse needs credit and changes indicated; logos, names and third-party works excluded. **No documented feed** (RSS page 404, Press Corner has no documented API; not scraped): items are added as files by an operator. Attribution: "Source: European Commission, <title>, <date>, CC BY 4.0; extracted fields by Resilience Map" | checked 2026-12-08 |
| MOFCOM and other non-EU official sites | C6, later | Official sites | Check per site | to check |
| Corporate supply-chain platform, **synthetic stand-in** (`services/platform`, ADR 0021) | Site stock reported by its customers (SPEC C2a) | Our own Kotlin service, `GET /v1/inventory-readings`, bearer key; contract `protocol/platform-api/v1.yaml` | Not a public source and not real data: every reading is generated, flagged synthetic, about "Demo" companies only. In production, customers' data crosses only under their recorded consent (ADR 0021 decision 6) | synthetic |

## Product codes (checked 2026-11-27)

| Code | Version | Description (official) | Gallium only? |
|---|---|---|---|
| **8112.92** | HS 2017 / 2022 | "Unwrought; waste and scrap; powders" under 8112.9 "Other" | **No**: pools gallium, germanium, indium, niobium, vanadium (HS 2022 moved hafnium and rhenium out, so the code is **not comparable** across 2017/2022) |
| **8112 92 89** | EU CN | "Unwrought gallium; gallium powders" | **Yes**. Trade in Comext every year 2002-2025 |
| 8112 92 21 | EU CN | Niobium, rhenium, gallium, indium, vanadium and germanium waste and scrap | No (scrap pooled since 2007) |
| 3818.00 / 3818 00 90 | HS 2022 / CN | Chemical elements and compounds doped for use in electronics, as discs, wafers... | No: doped GaAs wafers fall here, mixed with others |
| 2853.90 / 2853 90 90 | HS 2022 / CN | Other inorganic compounds | No: undoped GaAs wafers fall here |
| 8541.41 | HS 2022 | Light-emitting diodes (LED) | No |
| 8541.x, 8542.x | HS 2022 | Diodes, transistors, other semiconductor devices; ICs incl. 8542.33 "Amplifiers" | No: GaAs/GaN devices are mixed with silicon |

Only the US tariff isolates GaAs wafers (HTS 3818.00.00.10 doped, 2853.90.90.10 undoped).

**Consequences for the model** (to decide in SPEC, see PLAN):
- Gallium itself is measurable only in **EU-declared trade at CN8** (Comext 8112 92 89).
  World flows between non-EU countries exist only in pooled HS6 and need an inferred
  gallium share (`material_code.share`, a range).
- Gallium **scrap** cannot be separated in any code after 2007.
- Downstream steps (wafers, devices) have no gallium-specific trade code. Trade codes can
  serve only as upper bounds with an inferred gallium share, or the steps stay synthetic.

Open: read CN 2026 (Implementing Regulation (EU) 2025/1926) for 8112 92 89 and
8112 92 21 in a browser (EUR-Lex blocks automated fetches); confirm codes for gallium
oxide (likely 2825.90) and GaN (likely 2850).

## Facts (checked 2026-11-27; cite these sources when quoting)

1. **China's export controls.** MOFCOM and the General Administration of Customs announced
   on 2023-07-03 that from **2023-08-01** exports of gallium metal and compounds (nitride,
   oxide, phosphide, arsenide, indium gallium arsenide, selenide, antimonide) need an
   **export licence**: licensing, not a ban (MOFCOM Announcement [2023] No. 23; IEA policy
   17893; Covington, 2023-07-06).
2. **Ban to the US.** MOFCOM Announcement 2024 No. 46 (2024-12-03): exports of gallium,
   germanium and antimony to the US "in principle, will not be permitted". **Suspended**
   on 2025-11-09 until 2026-11-27 (Fastmarkets; USGS MCS 2026). Reported **extended to
   2027-01-27** on 2026-11-24 (VOA, 2026-11-26): *not yet confirmed from the MOFCOM notice*.
   Licensing for all destinations and the ban for US military end users remain.
3. **Production (USGS MCS 2026).** Primary low-purity gallium, 2024: China 839 t of a world
   848 t; USGS: "China accounted for 99% of worldwide primary low-purity gallium
   production." 2025 estimates are rounded (China and world both 900 t): quote 99%, not
   100%. Capacity 2025: China 1,600 t, world about 1,700 t. Refined high-purity output 2024
   about 320 t (MCS 2025; a different measure).
4. **Outside China (USGS MCS 2026).** Remaining primary producers: Japan and Russia (3 t
   and 6 t). Germany, Hungary and Kazakhstan stopped in 2016, 2015 and 2013; Ukraine
   probably in 2022; idle capacity thought to remain in Germany, Hungary, Kazakhstan, South
   Korea and Ukraine. New projects *announced* in Australia, Canada, Greece, Kazakhstan and
   South Korea.
   - Metlen (Greece): investment decision 2025-01-16, EUR 295.5 m, target 50 t/yr, start
     2027, full output 2028 (company release via ANP). *An announcement, not production.*
   - Rio Tinto / Indium Corporation (Quebec): pilot expected 2027; demonstration plant up to
     4 t/yr; commercial scale "could see" 40 t/yr (Rio Tinto, 2026-03-02). *Announcement.*
     An earlier release (2024-12) said 3.5 t/yr.
   - Germany (AOS Stade): restart announced 2021, "has not happened to date" (Institut für
     Seltene Erden); none found in 2025-26.
5. **EU dependency on China.** Sources disagree; always name the source:
   - Commission CRM study 2023: "China became major supplier to the EU with 71%"; annex
     table: 69%; EU import reliance for gallium processing 98%.
   - Commission CRM web page (undated): "77% of the EU's gallium comes from China".
   - Our own figure will come from Comext 8112 92 89 and will differ again; show the
     method.

## Attribution footer (UI)

"Trade data: Eurostat Comext (CC BY 4.0) and CEPII BACI (Etalab 2.0). Production: U.S.
Geological Survey, Mineral Commodity Summaries 2026. Some values are inferred or synthetic
and are marked as such."
