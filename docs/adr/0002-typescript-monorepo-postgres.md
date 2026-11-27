# ADR 0002: TypeScript monorepo, React, Node, PostgreSQL

Date: 2026-11-08 · Status: accepted

## Context
The target role names TypeScript, React, Node.js and PostgreSQL, with Kubernetes and
Terraform for infrastructure. The PoC should show depth in that stack and shared types from
database to UI.

## Decision
pnpm workspace monorepo; React + Vite front end; Node + Fastify API with zod schemas and
generated OpenAPI; PostgreSQL with typed migrations; vitest; Docker Compose locally;
Kubernetes and Terraform in the deployment phase.

## Consequences
One language end to end; domain logic in a pure package testable without I/O.

## Alternatives
Next.js full-stack (less clear separation of the API and the confidential module);
Kotlin/Spring (Prewave's core platform, but the ad for this product leads with TypeScript).
