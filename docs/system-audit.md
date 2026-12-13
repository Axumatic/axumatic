# Axumatic — System Audit & Delivery Roadmap

> **Living tracking document.** Updated at every implementation step: roadmap
> status, step log, and verification counts. Audited against the product
> mission below; nothing ships that is not reflected here.

## Mission

Axumatic is **drafting software**: the engineer enters the details, and the
system generates a **CAD drawing that can be used in AutoCAD**. It is not a
general CAD application and it performs **no heavy CAE** — no structural
analysis, no code checks, no certification. Validation and detailing only,
with explicit non-certification notices in the UI and in every deliverable.

## Verification baseline (2026-12-11, audited tree)

- **15 packages · 118 / 118 tests · 0 failures** — desktop 28 · module 29 ·
  application 12 · geometry 8 · database 7 · units 6 · dxf 4 · viewer-2d 4 ·
  pdf 3 · domain 3 · repositories 3 · viewer-3d 3 · excel 2 · contracts 2 ·
  graphic-language 4
- `pnpm -r typecheck` 0 errors · `pnpm build` exit 0

## Current status (audit summary)

| Layer | Status | Notes |
|---|---|---|
| Input | ✅ Real | 9-section footing form + editable Properties inspector, unit-aware (mm/cm/m), live engine-truth preview |
| Validation | ✅ Real | Standards-based (ISO 3766:2003, ES EN 1992-1-1 / CES 149:2015 Table 8.1N, BS 8666:2020, CES 101), field-specific rejection, never guesses engineering rules |
| Detailing geometry | ✅ Real | Bar shapes, hooks, bends, distribution, cut lengths, mandrel rules — drafting math, not analysis |
| Artifacts | ✅ Real | 5 JSON kinds: drawing-2d, scene-3d, reinforcement-schedule, bar-bending-schedule, export-manifest (provenance, fingerprints, revisions) |
| On-screen drafting | ✅ Real | Study-01 graphic language sheets (plan + sections), BBS tables, 3D view, precision workspace navigation |
| DXF / PDF / Excel generation | ⚠️ Built, disconnected | Tested libraries (`@axumatic/exchange-dxf/-pdf/-excel`) with **zero callers in the application** |
| Deliverable export (files) | ❌ Absent | Only file writes are settings and project backup. FILE-005 lifecycle not implemented (name helpers exist unused) |
| Elements | ⚠️ Isolated footing only | Column / beam / slab / stairs registered-but-hidden (agreed plan; more elements later) |

Mission pipeline as built today:

```
Enter details → Validate → Detail geometry → JSON artifacts → on-screen sheets ─╳→ FILE (.dxf for AutoCAD)
                                                                          dead end
```

## DXF readiness (the AutoCAD deliverable)

Foundations (real): `nasjidwg` 0.19.0 (MIT) ASCII DXF + DWG writer, `$INSUNITS`
mapping, read-back + `auditDrawing()` self-verification; 11 standard structural
layers (AIA-style `S-*`, ACI colors, lineweights, linetypes):
`S-CONC-OTLN`, `S-CONC-HIDD`, `S-REBR-MAIN`, `S-REBR-DIST`, `S-REBR-TOP`,
`S-REBR-DOWL`, `S-CONC-BLND`, `S-ANNO-DIMS`, `S-ANNO-TEXT`, `S-GRID-AXIS`,
`S-TITL-BLCK`. Content: plan outline + column, per-family rebar lines,
dimensions, grid refs, sections + level labels, notes + non-certification
notice. Status honestly flagged `experimental-pending-target-cad-verification`.

| Item | Screen sheets | DXF output |
|---|---|---|
| Dimension ticks + arrowheads, bold values | ✅ | ❌ exploded line + text only |
| Bar mark callouts (chips: `01 · 4× Ø16 …`) | ✅ | ❌ edge labels only |
| Cut hatching (concrete / soil) | ✅ | ❌ no HATCH entities |
| Title block + sheet frame | planned | layer reserved, no content |
| Verified in real AutoCAD | — | ❌ pending target-CAD verification |

**CAE audit: correct — none.** No FEM, no analysis, no code-checks anywhere.
Keep it that way.

## Findings

- **B1 (blocker, mission):** no deliverable export of any kind. Everything else
  is secondary to this.
- **G1:** DXF content is thinner than the screen sheets (dimensions,
  callouts, hatches, title block).
- **G2:** DXF never verified in real AutoCAD (open input — needs a target-CAD
  check on a real workstation).
- **G3:** FILE-005 export lifecycle (frozen, revision-stamped, stale-marked
  deliverables) unimplemented.
- **R1 (hygiene):** stray duplicate package `packages/modules/isolated-footing`
  (README + package.json only) declares the same package name as the real
  module — workspace-resolution landmine; remove it.
- **R2:** no visual QA in the build environment (rendering is logic-tested
  only).
- **R3:** known internal geometry trap — near-square bar-group banding —
  unfixed.

## Roadmap tracker (mission-first order)

| # | Step | Status | Landed in |
|---|---|---|---|
| P0.1 | **DXF export end-to-end**: Export action → `.dxf` file, FILE-005 revision-stamped name, provenance, stale marking | ☐ not started | |
| P0.2 | PDF export end-to-end (same lifecycle) | ☐ not started | |
| P0.3 | BBS / schedules Excel export end-to-end (same lifecycle) | ☐ not started | |
| P1.1 | DXF drafting quality: dimension ticks/arrowheads, bar mark callouts, title block content | ☐ not started | |
| P1.2 | Target-CAD verification in real AutoCAD (user workstation) → only then drop "experimental" | ☐ not started | |
| P2 | Sheet title block + frame on screen (Study-01 language) and PDF parity | ☐ not started | |
| P3 | More elements (column, beam, slab, stairs) — later, as approved | ☐ not started | |
| R1 | Remove the stray duplicate module package | ☐ not started | |

## Step log

| Date | Step | Result | PR | Verification |
|---|---|---|---|---|
| 2026-12-11 | System audit published; baseline recorded | this document | — | 15 pkgs · 118/118/0 · typecheck 0 · build 0 |

## Standing conventions

- Every implementation step updates **this document** (roadmap status + step
  log + verification counts) in the same change.
- Deliverables stay marked **experimental** until verified in target CAD;
  **no DWG claims** in product surfaces.
- Product strings never carry internal codes, task ids, or process vocabulary.
- One step at a time: plan → implement → verify → record → report.
