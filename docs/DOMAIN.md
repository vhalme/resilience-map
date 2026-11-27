# Domain brief

Research of 2026-11-07. **V** = verified in a source; **I** = inference. Re-check anything
time-sensitive before quoting it in an interview.

## 1. The problem (from the ad)

European governments needed months to find who could make basic medical equipment when
COVID hit, and the same again for ammunition after the invasion of Ukraine. If a port
closes or an export ban lands overnight, most still can't say which industries are exposed,
who can step in, or how quickly. The hard part, per the ad: answering that "with data that
its owners guard closely".

## 2. Why now: the EU has the powers, not the tool (V)

| Instrument | Status | Relevance |
|---|---|---|
| IMERA, Internal Market Emergency and Resilience Act (Reg. 2024/2747) | applies since 29 May 2026 | Contingency / vigilance / emergency modes; Commission information requests to companies on capacity, stocks, output (Art. 27); priority-rated requests (Art. 29). National single points of contact. Infringement proceedings vs 24 Member States over implementation (July 2026) |
| Critical Raw Materials Act (Reg. 2024/1252) | in force; amendment 2025/0385(COD) in trilogue | Supply-chain monitoring (concentration, import dependency, alternative suppliers), stress tests, large companies assess their own vulnerabilities (Art. 24). Benchmark: no more than 65% of a strategic material from one third country |
| RESourceEU (Dec 2025, ~EUR 3bn) | rolling out | Critical Raw Materials Centre (market intelligence, joint purchasing, stockpiling) |
| Economic security doctrine JOIN(2025) 977 | Dec 2025 | Economic Security Information Hub combining public and private information; Commission to assess powers to collect company-level supply-chain information |
| Chips Act 2.0 proposal COM(2026) 504 | June 2026, proposal | Mapping / alert / crisis phases; an industry-led B2B supply-chain platform ("digital twin"): companies contribute data and get aggregated insights back; stress tests |
| EDIP (Reg. 2025/2643) | in force 30.12.2025 | Defence supply-chain mapping and monitoring, stress tests, crisis information requests and priority orders |
| Critical Medicines Act | agreed 2026, OJ publication expected end-2026 | Vulnerability assessments over the Union list of critical medicines; resilience criteria in procurement. HERA already maps capacity and "ever-warm" production |
| NATO | 2024-2025 | List of 12 defence-critical raw materials: aluminium, beryllium, cobalt, **gallium**, germanium, graphite, lithium, manganese, platinum, rare earths, titanium, tungsten |
| Preparedness Union / Stockpiling Strategy | 2025 | Crisis dashboard for decision makers; EU stockpiling network; no budget until next MFF |

Austria: **ASCII**, Supply Chain Intelligence Institute Austria (2023-2028, EUR 10m from the
economy ministry and Upper Austria; WIFO, CSH, Logistikum, VNL). Reconstructs supply
networks from tax, VAT, payment and web data. Likely partner, reference or competitor (I).

## 3. Users and their decisions (I)

| User | Decision |
|---|---|
| Commission DG GROW (IMERA, CRMA) | Vigilance vs emergency; which goods are crisis-relevant; whom to send information requests or priority orders; stress tests; joint purchasing; stockpiles |
| HERA | What to stockpile; which capacity to keep warm |
| DG DEFIS, national defence procurement | Sole-source exposure in programmes; where to fund second sources |
| National economy ministries (IMERA contact points) | National exposure, subsidies, stockpiles, FDI screening |
| Crisis staffs (Austria SKKM, Germany BBK) | After a shock: which sectors fail first, and when |
| Economic Security Information Hub (EEAS/INTCEN) | Combined public/private intelligence; classified hosting likely |
| Statistical offices, central banks | Data partners (VAT and customs microdata) more than buyers |

## 4. Existing tools and the gap

- **EU in-house (V):** JRC Raw Materials Information System (RMIS, 100 materials, trade
  profiles); DG GROW's SCAN (price-up / volume-down anomalies in customs data); dependency
  thresholds. All country-and-product level (I).
- **US vendors (V):** Govini, Exiger, Altana, Interos; e.g. the USD 919m GSA SCRIPTS vehicle
  for supply-chain illumination. None European (I), which matters to a sovereignty-minded
  buyer.
- **Research (V):** CSH's ESRI (Diem, Thurner et al., Scientific Reports 2022) on the
  Hungarian VAT network (~91k firms): 32 firms (0.035%) would hit ~23% of national output;
  network position matters more than size. Needs tax-authority data.
- **The gap (I):** firm-level dependencies, real substitute capacity and switching time.
  The owners hold that data, which is exactly what IMERA / EDIP / Chips 2.0 information
  requests target.

## 5. What Prewave already has (V, vendor-stated)

- Supplier graph ~2.6M sites and site groups, growing ~100k/month; risk data on 1.3M
  suppliers.
- Monitoring in 400+ languages, 140 risk types.
- Tier-N mapping: public bill-of-lading records read by AI (supplier to customer, goods by
  HS code), media screening, customer and supplier uploads; mapping runs on request.
- Proactive / Quantified Resilience: Hilti's business-interruption model; since Oct 2026
  BOMs, inventory and alternative sources combined with risk data.
- Limits (I): the graph is inferred; bill-of-lading data is thin for intra-EU trade; no
  spare-capacity or switching-time data.

## 6. Techniques for "data its owners guard closely"

Three layers (I), built on known techniques (V where cited):

1. **Baseline without asking anyone:** trade statistics, production statistics,
   input-output tables, registries, news extraction.
2. **Targeted, voluntary, aggregate-only answers from owners:**
   - minimum-count thresholds (no figure unless at least k firms contribute; also a
     dominance rule so one firm can't be most of the total);
   - per-owner encryption, operator can't read raw answers;
   - confidential computing (TEEs) on EU / sovereign cloud;
   - secure multi-party computation: Eurostat JOCONDE with Cybernetica Sharemind
     (2023-2026); UN PET Lab pilots on trade data (2022); academic MPC for supplier-network
     risk without revealing edges (IACR ePrint 2022/105);
   - data-space model (Catena-X / Eclipse Tractus-X): each firm knows only its direct
     links; tier-n resolved hop by hop through connectors under usage policies; no central
     repository;
   - differential privacy on published aggregates.
3. **Compulsion only in a crisis,** with the legal basis recorded per request.

Why the ad lists **cryptography** and **Electron** (I, a guess): perhaps a client at the
company that encrypts or pre-aggregates answers locally, or a client for restricted
networks.

## 7. Why gallium for the PoC

On the EU critical raw materials list and NATO's 12. China dominates primary production
and introduced export controls on gallium in 2023 (verify exact dates and scope in
`DATA-SOURCES.md` before quoting). Downstream: compound semiconductors (GaAs, GaN), RF
chips, LEDs, power electronics, defence radar. Small enough to model end to end; real
enough to be the "export ban lands overnight" case from the ad.

## Sources (selection)

- IMERA: https://single-market-economy.ec.europa.eu/single-market/internal-market-emergency-and-resilience-act_en
- CRMA / economic security overview: https://www.kommerskollegium.se/globalassets/publikationer/rapporter/2026/de-risky-business.pdf
- Chips Act 2.0 crisis regime: https://www.freshfields.com/en/our-thinking/briefings/2026/08/when-chips-run-short-the-crisis-regime-of-the-chips-act-2.0
- EDIP: https://www.gleisslutz.com/en/know-how/edip-takes-force-new-rules-arms-industry-and-its-supply-chain
- NATO defence production action plan: https://www.nato.int/en/about-us/official-texts-and-resources/official-texts/2025/02/13/updated-defence-production-action-plan
- ASCII: https://www.wifo.ac.at/en/news/launch-of-supply-chain-intelligence-institute-austria/
- ESRI paper: https://link.springer.com/article/10.1038/s41598-022-11522-z
- JRC RMIS: https://rmis.jrc.ec.europa.eu
- Catena-X traceability: https://eclipse-tractusx.github.io/docs-kits/next/kits/Traceability%20Kit/Architecture%20View%20Traceability%20Kit
- MPC supplier networks: https://eprint.iacr.org/2022/105
- Prewave Tier-N: https://prewave.com/tier-n-transparency ; Series B: https://tech.eu/2024/06/25/prewave-raises-eur63m-to-enhance-supply-chain-sustainability-and-compliance/
