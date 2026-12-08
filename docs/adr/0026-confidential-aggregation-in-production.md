# ADR 0026: Confidential aggregation in production: options, and the dominance rule

Date: 2026-12-08 · Status: proposed (for discussion; nothing here is built)

## Context
The PoC answers "data that its owners guard closely" with two-server additive secret
sharing: owners split each answer on their own machine and send one encrypted share to
each of two aggregators run by independent operators; only a total is released, and only
if at least k answered (ADRs 0005, 0020, 0022; PROTOCOL.md). A production service for
European governments would have to choose deliberately among the mature options.

## Options
1. **This protocol, on IETF DAP** (draft-ietf-ppm-dap, Prio3): the same two-server model,
   standardised, with a validity proof per input that ours lacks; proven at scale (ISRG's
   COVID exposure-notification analytics). Our signed requests, legal basis, invitations
   and certified owners stay on top (ADR 0020). Trust: two operators that do not collude,
   ideally in different jurisdictions.
2. **Confidential computing (TEE):** one aggregator in a hardware enclave on EU or
   sovereign cloud, with remote attestation checked by the owner client. Simple to run and
   computes anything (medians, the dominance rule). Trust moves to the chip vendor and the
   attestation chain; side channels are a known risk.
3. **General MPC** (Sharemind, as in Eurostat's JOCONDE pilot): any computation on shared
   data, three servers typically, slower and heavier to operate.
4. **Data-space federation** (Catena-X / Eclipse Tractus-X connectors): no central
   collection at all; each firm keeps its data and answers under usage policies hop by
   hop. Fits supplier-link questions; weaker for a national total, where someone must
   still add the answers up.

## The dominance rule
Statistical disclosure control asks for more than k: no single contributor may make up
more than p% of a total, or the total reveals that firm's figure to the others. On
additively shared data the aggregators cannot compare an answer against the total. The PoC
enforces k only, and says so. Ways to add it: a secure comparison protocol between the two
aggregators; range proofs from each client against a bound; or a TEE that checks it.
Differential privacy on released totals is a complementary option for repeated
questions, at a cost in accuracy that small groups of firms would feel.

## Recommendation (for discussion)
DAP underneath for the cryptographic core once stable (option 1), the governance layer of
this PoC on top, and a TEE-based check of the dominance rule as an extra layer (option 2),
so that neither trust assumption alone carries the guarantee. Data-space federation for
supplier-link questions, where a central total is not the goal.
