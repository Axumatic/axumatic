# ADR-0003: MIT Foundation Stack for CAD Exchange, Viewers, PDF, and Excel (`OD-005`, `OD-008`, `OD-009`)

- **Status:** Accepted
- **Date:** 2026-12-09
- **Updates:** `OD-005` (DXF implementation and target CAD), `OD-008` (2D/3D viewers), `OD-009` (PDF/Excel tooling)
- **Sources:** Primary registry, license, and source-code audit conducted across npm and GitHub repositories.

## Context

Building low-level DXF/DWG binary/ASCII serializers, CAD entity parsers, WebGL scene graphs, `.xlsx` OpenXML writers, and `.pdf` stream generators from scratch introduces high defect risk and diverts engineering effort from structural detailing accuracy. Conversely, adopting unverified or restrictively licensed (`GPL`/`LGPL`/unlicensed) repositories would violate Axumatic's commercial/offline desktop distribution requirements or architectural boundaries.

## Decision

Axumatic adopts the following **source-audited, permissive `MIT`-licensed** packages pinned to exact verified versions, strictly confined behind adapter packages (`@axumatic/exchange-*` and `@axumatic/viewer-*`) so `@axumatic/engineering-*` remains dependency-pure:

| Capability | Workspace Adapter Package | Selected MIT Package(s) | Pinned Version | Verification Summary |
|---|---|---|---|---|
| **DXF / DWG Exchange** | `@axumatic/exchange-dxf` | `nasjidwg` | `0.19.0` | `MIT`, zero runtime dependencies, pure TypeScript ESM, clean-room provenance (no GPL LibreDWG code), neutral `Drawing` AST supporting layers, linetypes, lines, polylines with bulges, arcs, hatches, dimensions, `MText`, `$INSUNITS`, and ASCII/Binary DXF + DWG writers. |
| **2D CAD Sheet Viewer** | `@axumatic/viewer-2d` | `dxf-render` + `three` | `1.7.2` + `0.187.0` | `MIT` (`arbaev/dxf-kit`), TypeScript ESM + `.d.ts`, `dxf-render/parser` + Three.js 2D CAD entity renderer (`opentype.js` text support). |
| **3D Concrete & Rebar Viewer** | `@axumatic/viewer-3d` | `three` + `@types/three` | `0.187.0` | `MIT`, industry-standard 3D scene graph for concrete solids, 3D rebar tube meshes, clipping planes, and element picking. |
| **Excel Schedules & BBS** | `@axumatic/exchange-excel` | `exceljs` | `4.4.0` | `MIT`, offline `.xlsx` workbook/worksheet creation, cell borders, number formatting, merged title blocks, formulas, and print setup. |
| **Vector PDF Sheets & Reports** | `@axumatic/exchange-pdf` | `pdf-lib` & `pdfkit` (`@types/pdfkit`) | `1.17.1` & `0.21.0` (`0.17.7`) | `MIT`, deterministic offline vector drawing primitives, embedded fonts, multi-page schedule pagination, and PDF document metadata/assembly. |

## Explicitly Rejected Candidates

- `BartoszJaracz/RC-Detailing-Automation`: **Rejected** — `LICENSE` is *All rights reserved* (portfolio demonstration only).
- `amrit3701/FreeCAD-Reinforcement`: **Rejected** — `LGPL-2.0-or-later` and coupled to FreeCAD/OpenCASCADE runtime.
- `rahuldhole/rdcad-express`: **Rejected** — hardcoded toy constants (`cover = 50`, silent `|| 10` fallbacks).
- `pucejuice/concrete-section`, `Tensora-Structure`, `mirabidhussain/structural-analysis-and-design-app`, `thankids-sudo/structura-AI`: **Rejected** — no permissive open-source license on GitHub and/or mismatched domain.

## Boundary & Verification Rules

1. `@axumatic/engineering-units`, `@axumatic/engineering-geometry`, `@axumatic/engineering-domain`, and `@axumatic/module-isolated-footing` **must never import** `nasjidwg`, `dxf-render`, `three`, `exceljs`, `pdf-lib`, or `pdfkit`.
2. Every third-party API signature must be verified directly against its installed `.d.ts` definitions in `node_modules` and exercised via automated smoke/contract tests before building higher-level exporters or viewers.
3. Every generated deliverable (DXF, PDF, XLSX) must carry provenance metadata and the mandatory non-certification notice (`"Draft for engineering review — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy."`).
