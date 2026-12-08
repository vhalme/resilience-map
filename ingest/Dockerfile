# The ingest jobs (ADR 0006, ADR 0023 decision 7): the monthly Comext run as a Kubernetes
# CronJob. Built from ingest/; dependencies pinned by uv.lock.
FROM python:3.13-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src src
COPY mappings mappings
RUN uv sync --frozen --no-dev

FROM python:3.13-slim
RUN useradd --system --uid 1000 ingest
COPY --from=build /app /app
ENV PATH=/app/.venv/bin:$PATH
USER ingest
WORKDIR /app
ENTRYPOINT []
CMD ["resmap-ingest", "--help"]
