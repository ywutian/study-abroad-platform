# ADR-0023 — Validation runtime and Node 24

Status: proposed for release review

Date: 2026-12-07

## Context

The release audit identifies Zod 3.25.76 as affected by GHSA-mrhx-c7xc-m3w5. The upstream fix in 4.6.6 checks declared collection size limits before processing elements. The package still distributes its previous implementation under `zod/v3`. Application schemas must use the patched runtime. [Advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) · [Upstream fix](https://github.com/colinhacks/zod/commit/a0ebf970f2d752e5f58527cd2942ff48be4f46bd)

Vercel rejected the project's Node 20 deployment. The recovery uses Node 24 for build and deployment parity.

## Decision

This decision replaces items 2 and 3 of [ADR-0021, Dependency Version Pinning](0021-dependency-version-pinning.md). Pin Zod 4.6.6 across the API, web application, shared form schemas and dependency overrides. Route application validators through the package's default entry. React Hook Form uses its v4-compatible resolver. Model policy parsing must retain the canonical representation of existing snapshots, including absent optional fields.

Pin the deployment toolchain to Node 24. The frozen lockfile, immutable workflow action references, scoped dependency updates and restriction on blanket deduplication in ADR-0021 continue to apply.

## Verification

The dependency guard compares the root override, all three direct dependency declarations and the resolved lockfile versions to 4.6.6. The workflow verification test checks the five-claim boundary before reading any claim details in an over-limit batch. The release also requires frozen installation, the dependency audit, shared compilation, API and web checks, and validation through the form and provider integrations.
