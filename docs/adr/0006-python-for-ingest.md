# ADR 0006: Python (DuckDB) for data ingest

Date: 2026-11-08 · Status: accepted (2026-11-27)

## Context
BACI ships as large yearly CSV files (all countries x HS6 products); Eurostat and USGS
data come as CSV/TSV/Excel. Ingest is batch, run rarely, and mostly filtering, joining
and reshaping.

## Decision
Ingest in Python with DuckDB (SQL directly over the CSV files) and pandas where needed,
writing into PostgreSQL. Loaders write observations only through `append_observation()`
(ADR 0008), so the append-only rule and the outbox hold for Python too. pytest for loaders,
with small fixture files committed. Forecasting models and backtests (SPEC C10) live in the
same Python project. Everything that serves users stays TypeScript.

## Consequences
A second runtime in the repo, confined to `ingest/` with its own lockfile (uv). The ad asks
for "the judgement to know when a different language is the right call"; this is that
call, made where the tooling advantage is clear.

## Alternatives
Node streaming parsers (works, more code, slower to iterate on data questions); dbt (more
than needed for a few sources).
