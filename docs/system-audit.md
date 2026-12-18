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

## Verification baseline (2026-12-16, Properties shape management)

- **15 packages · 159 / 159 tests · 0 failures** (shape editing end to end) — **desktop 55** · module 32 ·
  application 12 · geometry 8 · database 7 · **units 7** · dxf 6 · **viewer-2d 6** ·
  pdf 4 · domain 3 · repositories 4 · viewer-3d 3 · excel 3 · contracts 2 ·
  graphic-language 7
- `pnpm -r typecheck` 0 errors · `pnpm build` exit 0
- Previous baselines: 155/155/0 (S1 steel shape identity) · 153/153/0 (dock grid fix + toggle placement) · 140/140/0 (workspace annotations) · 139/139/0 (1:50 scale + wording drop) ·
  138/138/0 (light-theme UI fixes) · 136/136/0 (presentation polish) · 134/134/0 (DXF cut hatching) ·
  133/133/0 (PDF design-language parity) ·
  133/133/0 (layout polish) · 131/131/0 (Excel export) ·
  130/130/0 (PDF export) · 129/129/0 (sheet presentation) · 125/125/0 (P1.1) ·
  124/124/0 (P0.1) · 118/118/0 (2026-12-11 audit tree)

## Current status (audit summary)

| Layer | Status | Notes |
|---|---|---|
| Input | ✅ Real | 9-section footing form + editable Properties inspector, unit-aware (mm/cm/m), live engine-truth preview |
| Validation | ✅ Real | Standards-based (ISO 3766:2003, ES EN 1992-1-1 / CES 149:2015 Table 8.1N, BS 8666:2020, CES 101), field-specific rejection, never guesses engineering rules |
| Detailing geometry | ✅ Real | Bar shapes, hooks, bends, distribution, cut lengths, mandrel rules — drafting math, not analysis |
| Artifacts | ✅ Real | 5 JSON kinds: drawing-2d, scene-3d, reinforcement-schedule, bar-bending-schedule, export-manifest (provenance, fingerprints, revisions) |
| On-screen drafting | ✅ Real | Study-01 graphic language sheets (plan + sections), BBS tables, 3D view, precision workspace navigation |
| DXF / PDF / Excel generation | ✅ All wired | Export actions produce real `.dxf` (P0.1/P1.1), `.pdf` (P0.2) and `.xlsx` (P0.3) deliverables |
| Deliverable export (files) | ✅ FILE-005 lifecycle live | Revision-stamped names `{MARK}-plan-rev{N}.{dxf\|pdf}`, provenance title blocks, persisted per-project export records with outdated marking |
| Elements | ⚠️ Isolated footing only | Column / beam / slab / stairs registered-but-hidden (agreed plan; more elements later) |

Mission pipeline as built today:

```
Enter details → Validate → Detail geometry → JSON artifacts → on-screen sheets → FILE (.dxf / .pdf / .xlsx)
```

## DXF readiness (the AutoCAD deliverable)

Foundations (real): `nasjidwg` 0.19.0 (MIT) ASCII DXF + DWG writer, `$INSUNITS`
mapping, read-back + `auditDrawing()` self-verification; 13 standard structural
layers (AIA-style `S-*`, ACI colors, lineweights, linetypes):
`S-CONC-OTLN`, `S-CONC-HIDD`, `S-REBR-MAIN`, `S-REBR-DIST`, `S-REBR-TOP`,
`S-REBR-DOWL`, `S-CONC-BLND`, `S-CONC-PATT`, `S-SOIL-PATT`, `S-ANNO-DIMS`,
`S-ANNO-TEXT`, `S-GRID-AXIS`, `S-TITL-BLCK`. Content: plan outline + column,
per-family rebar lines, dimensions, grid refs, sections + level labels,
cut-fill HATCH entities in the sections (`AR-CONC` concrete with aggregate
dot lines; `EARTH` soil stipple around the members below ground level;
blinding solid fill), notes + non-certification notice. Status honestly flagged `experimental-pending-target-cad-verification`.

| Item | Screen sheets | DXF output |
|---|---|---|
| Dimension ticks + arrowheads, bold values | ✅ | ✅ since P1.1: extension lines, filled-look arrowheads, value above the line, chained offsets |
| Bar mark callouts (chips: `01 · 4× Ø16 …`) | ✅ | ✅ since P1.1: `01  4-%%c16 @ 150` on ISO 3766 reference lines (shoulder + inclined leader + arrowhead), placed clear of geometry |
| Cut hatching (concrete / soil) | ✅ | ✅ HATCH entities: `AR-CONC` + `EARTH` ISO patterns, `S-CONC-PATT` / `S-SOIL-PATT` |
| Title block + sheet frame | planned | ✅ since P1.1: ISO 7200 title block + sheet frame on `S-TITL-BLCK` |
| Verified in real AutoCAD | — | ❌ pending target-CAD verification |
| Export action in the app | — | ✅ since P0.1: File menu + sheet toolbar → real `.dxf` file, `{MARK}-plan-rev{N}.dxf` |

**CAE audit: correct — none.** No FEM, no analysis, no code-checks anywhere.
Keep it that way.

## Findings

- **B1 (blocker, mission): no deliverable export of any kind — RESOLVED**
  (P0.1 DXF, P0.2 PDF, P0.3 Excel): export actions produce real `.dxf` / `.pdf`
  / `.xlsx` deliverables with the FILE-005 lifecycle.
- **G1: DXF content thinner than the screen sheets — RESOLVED by P1.1** for
  dimensions (extension lines, arrowheads, value above the line, chained
  offsets), bar callouts (ISO 3766 reference lines with leaders + arrowheads,
  placed clear of geometry) and the title block (ISO 7200 fields). Cut
  hatching in DXF remains open (listed under P2).
- **G2 (target-CAD verification) — PARTIAL by real AutoCAD use (2026-12-12):**
  the exported file opens correctly in AutoCAD. Findings from that check —
  Unicode punctuation (· × —) degrading to "?" in SHX text, overlapping
  callouts, unprofessional proportions — are all addressed by P1.1 (ASCII +
  %%c/%%d/%%p control-code text policy, collision-free professional layout,
  1:25 annotation sizing). **Closed 2026-12-13/14**: the user re-checked the
  fixed export in AutoCAD and it passes, so the "EXPERIMENTAL DXF EXPORT"
  wording is dropped everywhere (PR #37) and annotation furniture is retuned
  to the standard 1:50 plot (3.0–5.6 mm plotted text).
- **G3: FILE-005 export lifecycle unimplemented — RESOLVED for DXF by P0.1**
  (revision-stamped `{MARK}-plan-rev{N}.dxf`, provenance in the title block,
  export records persisted in the project, outdated marking when inputs change,
  save dialog never silently overwrites).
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
| P0.1 | **DXF export end-to-end**: Export action → `.dxf` file, FILE-005 revision-stamped name, provenance, stale marking | ✅ shipped | PR #25 |
| P0.2 | PDF export end-to-end (same lifecycle): File menu + toolbar action → `{MARK}-plan-rev{N}.pdf` (drawing sheet + reinforcement/BBS schedules), provenance title block, persisted export records with outdated marking | ✅ shipped | PR #28 |
| P0.3 | BBS / schedules Excel export end-to-end (same lifecycle): File menu + toolbar action → `{MARK}-reinforcement-schedules-rev{N}.xlsx` (reinforcement schedule + BBS sheets, method + rounding notes, provenance), export records with outdated marking | ✅ shipped | PR #29 |
| P1.1 | DXF drafting quality: dimension ticks/arrowheads, bar mark callouts, title block content | ✅ shipped | PR #26 |
| P1.2 | Target-CAD verification in real AutoCAD (user workstation) → only then drop "experimental" | ✅ shipped | PR #37 (user verified the DXF in AutoCAD 2026-12-13; wording dropped) |
| P1.2b | Standard export scale: sheets at **1:50** (ISO 5455 preferred; foundation-plan convention) with deliberate whitespace instead of filling the page; oversize views step down the ISO 1:100/1:200/1:500/1:1000 ladder; PDF exports the scale picker; DXF annotation furniture doubled for 3.0–5.6 mm plotted text (ISO 3098) | ✅ shipped | PR #37 |
| P2 | Sheet presentation on screen — clone of the plan-view UI design (`design-reviews/12-footing-plan-view.png`, archived), both themes: full-bleed drawing pane (no card/frame/caption, no banner — per review), fixed UI title block (title + clay underline + SCALE + materials line), design steels (clay main / warm-white distribution + starters), aggregate-speckle plan poche, cream callout chips, clay section pills, grid bubbles, level markers | ✅ shipped | PR #27, reworked per design in PR #30 |
| P2b | PDF parity with the design-cloned sheet presentation (light / print-ready theme per user): family colours + end-on leg dots, aggregate poche, cream chips, grid bubbles, A-A pills, sheet-style view titles, centred dims — inside the kept ISO frame + title block + schedules | ✅ shipped | PR #33 |
| P2c | DXF cut hatching (HATCH entities, sections only): ISO `AR-CONC` concrete + `EARTH` soil patterns, member-island soil banding, `S-CONC-PATT` / `S-SOIL-PATT` layers | ✅ shipped | PR #34 |
| P2d | Presentation polish (review fixes): PDF drafting lines solid (chain line kept), shape sketch glyph beside the shape name in app + PDF + Excel schedules, no text/graphic overlaps, column in its own visible mark tone, Axumatic-branded PDF/Excel schedule styling, chip/pill/soil-band collision cleanup | ✅ shipped | PR #35 |
| P2e | Workspace annotation professionalism (review image-19), both themes: callout reference lines routed around other annotation boxes (ISO 3766 kinked leaders) instead of striking chips/labels, terminators are ink arrowheads (plan dots stay exclusive to steel seen end-on), dimension chains break around section pills, chip label text centred on its chip, workspace sheet label `SCALE 1:50` (consistent with exports) | ✅ shipped | PR #38 |
| P2l | **Properties shape management** — DONE 2026-12-16: bar shape + end leg height editable in Properties for bottom mat (shared / X/Y per "Different X/Y reinforcement"), top mat (when present) and starter bars ("Bar shape / anchorage" + bottom hook leg); form vocabulary + form semantics (straight drops the leg key; optional sections never fabricated; legacy shape derived from leg height = engine resolveBarShape parity); engine issues map onto inspector rows; Apply auto-regenerates | ✅ done | 2026-12-16 |
| P2k | **Steel shapes & cut lengths (BS 8666 scheduling)** — plan approved 2026-12-16 (defaults: cut length stays exact centreline; site 2Ø stays as labelled 3rd option). **S1 DONE 2026-12-16**: A/B/C dimension letters + free-dimension convention + sketch letters + BS shape code in schedules (app/PDF/Excel). Remaining S2–S5: codified **BS 8666 formula method** (r-aware, Method A outside-dims) alongside exact centreline (ISO 3766 Method B) and the labelled site 2Ø convention; bend-validity advisories (P end projection ≥5d/90mm per BS 8666 7.4, ≥4d straight between bends + Table 4 X minima, unused `minimumStraightHookTailMultiplier` wired); mandrel advisory = max(EC2 Table 8.1N 4Ø/7Ø, BS 8666 former 2r = 4d/7d/8d/14d by Ø); BS rounding (dims 5mm, total up 25mm) + Table 7 tolerance notes; ISO 3766 §7.2/7.3 schedule columns | 🔶 S1/5 done | 2026-12-16 |
| P2j | Dock collapse correctness + toggle grouping (review): the workbench keeps **stable grid children** (both splitters always render at 0px when collapsed) so collapsing a dock no longer shifts the canvas into a 0px column or hides the other restore rail — Project Explorer and Properties now close/reopen identically (× , restore rail, View menu); mode toggles moved to the **top of the group they control** (a bottom-placed toggle reads as belonging to the next field) | ✅ shipped | PR #44 |
| P2i | Form/panel UX professionalism (review image-21): checkboxes render as **compact switches** (engaged = clay `#DF895E`, both themes — replaces the legacy square-check and the native accent checkbox, incl. the `background` shorthand trap removal), mode toggles carry **hint lines** stating what changes when off, and collapsed docks are **reopenable from the View menu** (Project Explorer / Properties) with clearly visible restore rails | ✅ shipped | PR #43 |
| P2h | Input form simplification (New Isolated Footing dialog + properties inspector): one shared **Concrete cover** applied to bottom/top/side; shared bottom X/Y diameter + spacing (and shape/end leg) behind a **Different X/Y reinforcement** toggle (default OFF); square-by-default **Footing size** behind a **Rectangular footing** toggle; **Apply changes auto-regenerates** the design; mode switching never deletes entered values (helpers + pins) | ✅ shipped | PR #42 |
| P2g | Missing left edge of the footing/support outlines: closed sheet polylines render as `<polygon>` (an SVG `<polyline>` never strokes the closing segment, so one edge of every closed shape was silently dropped) + renderer regression pin | ✅ shipped | PR #40 |
| P2f | Column support-mark identity (review): the plan's column/pedestal box is an opaque **paper knockout** with the bright marker edge (Study 01 / PDF `drawSupport` parity) — it hides the bars under it and reads as its own solid mark instead of transparent footing speckle; `GraphicFill` gains `'paper'` | ✅ shipped | PR #39 |
| P3 | More elements (column, beam, slab, stairs) — later, as approved | ☐ not started | |
| R1 | Remove the stray duplicate module package | ☐ not started | |

## Step log

### 2026-12-16 — Properties shape management (P2l)

- User: Properties had no way to manage/update the bar shape — design it
  carefully end to end like the other properties. Delivered in the inspector's
  edit pipeline (draft → Apply → engine validate → auto-regenerate):
  - Bottom mat: "Bar shape" + conditional "End leg height" (shared mode writes
    both directions via `bottomBarFieldPaths`, per-direction rows under the
    existing X/Y toggle; its hint now matches the form's approved wording
    "…one diameter, spacing and bar shape."). Top mat rows appear only when a
    top mat exists; starter rows ("Starter bars — bar shape / anchorage" +
    conditional "Starter bars — bottom hook leg length") only when starter
    bars exist.
  - `properties-edit.ts` semantics: `legFor` (straight shape removes the
    end-leg key exactly like the form builder), `presentOnlyWith` (optional
    sections are never fabricated — ENG-002), `shapeFallbackFrom` (legacy
    records without a shape key resolve from the leg height exactly like the
    engine's `resolveBarShape`). `hasDifferentXYBottomRebar` now includes
    shape + end leg so distinct shapes open the X/Y mode.
  - Options and labels are the form's exact vocabulary; engine issues
    (BAR_SHAPE_REQUIRES_LEG / BAR_SHAPE_HOOK_CONTRADICTORY /
    starterBars.* paths) land on the matching rows.
- Tests 159/159/0 (desktop +4: shape round-trip + legacy/no-fabrication in
  properties-edit, label/parity pins, updateElementInput shape e2e with
  field-path issue mapping). Typecheck 0, build 0.

### 2026-12-16 — S1: BS 8666 shape identity in schedules (P2k step 1 of 5)

- User approved the steel-shape plan with both recommendations (default cut
  length stays exact centreline; site 2Ø method stays as a labelled third
  option). Implemented S1 only (one step at a time):
  - `labelBbsShapeDimensions` in `@axumatic/engineering-units`: letters run
    along the scheduled legs (A, B, C…); the free dimension (Table 5 tolerance
    absorber) is parenthesized — shape 11 → (B), shape 21 → (C), straight (00)
    → single A. Text form e.g. `A=450, B=1200, (C)=450`.
  - Schedule/BBS payload rows (both v1 payloads) gain `shapeDimensions[]` +
    `shapeDimensionsText`; app BBS table shows `BS 8666 shape NN — …` + a
    `Bending dims (mm)` column; sketch glyphs (app SVG / PDFKit / Excel PNG
    3×5 bitmap font) carry the letters with the free dim in parentheses.
  - PDF `Bending Dims` column + code-prefixed shape names; Excel `Bending Dims
    (mm)` + `Shape / Dimensions` column + code prefix in all sheets.
  - Letter convention pinned in DESIGN_RULES.md; rows pass through
    deliverables adapters unchanged (optional field, non-breaking).
- Tests 155/155/0 (units +1 lettering test; desktop +1 App pins; module e2e
  lettering loop; module unit test `A=150, B=1900, (C)=150` pin; pdf/excel
  corpus pins). Typecheck 0, build 0.
- Next (on request): S2 codified cut-length methods (BS 8666 formula, r-aware).

### 2026-12-16 — Research: steel bar shapes & cut lengths (planning only)

- User asked for deep research on L/U bar shapes, steel lengths and similar,
  then a plan before any implementation. Findings preserved:
  - **BS 8666:2020** = scheduling standard for Ethiopia (BS-era practice, no
    conflicting local shape standard; CES 149 = ES EN 1992-1-1 covers mandrels).
    Shape map confirmed: 00 straight, 11 = one 90° bend `L = A + (B) − 0.5r − d`,
    21 = two 90° bends (U) `L = A + B + (C) − r − 2d`; dimensions measured
    OUTSIDE-to-OUTSIDE (Cl. 7.1); one dimension in parentheses = free dimension
    absorbing tolerances (8.1.3); 99 + dimensioned sketch for anything else.
  - **The site "2Ø per 90°" rule IS BS 8666 at the minimum radius** (r = 2d for
    d ≤ 16: 0.5r + d = 2d; U: r + 2d = 4d = 2d/bend) — but under-deducts when
    the actual former is larger (d = 20: r = 3.5d → 2.75d/bend). Codified method
    must be r-aware.
  - **ISO 3766:2003 Cl. 7.2(e)**: schedules must state Method A (outside dims)
    or Method B (centreline) — current labels verified correct (centreline-arc =
    Method B; 2Ø = empirical non-codified). Schedule columns per §7.2/7.3:
    member, mark, steel type, Ø, cut length + method, quantities, total length,
    shape code, end hooks, bending dims (sketch), revision index.
  - **Bend-validity minima**: end legs/hooks ≥ 5d straight beyond the bend curve
    & ≥ 90 mm practical (BS 8666 7.4 = the 5Ø tail rule, currently uncoded);
    ≥ 4d straight between adjacent bends, X ≥ 10d/75mm (≤16) or 13d (>16);
    tolerances Table 7 (cut ±25; bend ±5 / +5–10 / +5–25 by size); rounding:
    dims to nearest 5 mm, cut length rounded UP to 25 mm multiple (7.2).
  - **Mandrels**: EC2 Table 8.1N (4Ø ≤16, 7Ø >16) matches BS 8666 formers for
    d ≤ 25 (2r = 4d/7d) but BS 8666 is stricter at Ø32 (8d) and Ø40 (14d).
  - Site practice (Ethiopian contractors, IS/BBS templates): 1d/2d/3d/4d per
    45/90/135/180° bend (= 2d·(α/90) at standard angles), mass d²/162 kg/m
    (identical to our 7850 kg/m³ catalog), QA/QC double-check convention.
- Plan (5 one-at-a-time steps: S1 shape/dimension letters → S2 codified methods
  → S3 validity advisories → S4 rounding/tolerances → S5 ISO schedule layout)
  presented in chat; implementation starts on user approval.
- No code changed in this step.

### 2026-12-16 — Dock grid fix + toggle placement

- User review: (1) the mode toggle at the bottom of its group "looks like it is
  for the next one" — move the ON/OFF control to the top of the fields it
  governs; (2) closing the Project Explorer "destroys everything" and the
  Properties panel needs the same close/reopen behavior.
- **Root cause (2)**: the workbench is a 5-column grid, but the splitter rows
  rendered conditionally (`!collapsed ? … : null`) — collapsing a dock removed
  a grid child and shifted every later child one column left: the canvas landed
  in the 0px splitter column (layout destroyed) and the opposite dock's restore
  rail landed in a 0px column (unreachable). Fix: both splitters always render
  (0px wide, inert when collapsed) so all 5 columns keep their slots. Both
  docks now close/reopen identically: × in the panel header, the restore rail,
  and the View menu entries.
- **Fix (1)**: "Rectangular footing" and "Different X/Y reinforcement" lead
  their groups in both input surfaces (dialog + inspector), hint lines kept.
- Tests: toggle-placement pins + stable-grid-children pins — desktop 48→50.
- **Verification**: **153/153/0 · typecheck 0 · build 0** (baseline 151→153).
- PR #44 merged.

### 2026-12-15 — Form UX professionalism (switch controls + dock reopen)

- User review (image-21): the mode checkbox looked unprofessional and its UX
  was confusing; closing the Properties panel left no discoverable way to reopen
  it; general UX polish requested.
- **Switch control**: all checkboxes now render as compact switches (track +
  sliding thumb, real UI) with **engaged = brand clay `#DF895E`** in both
  themes (brand law: clay for engaged states). Replaces the legacy 16px square
  checkmark block (which used the `background` shorthand — removed) and the
  native `accent-color` checkbox behind the mode toggles. Vocabulary recorded
  in `DESIGN_RULES.md` (Application chrome).
- **Toggle clarity**: mode toggles ("Rectangular footing", "Different X/Y
  reinforcement", both surfaces) carry hint lines stating exactly what changes
  when off; label typography matches form fields (no more uppercase chip look).
- **Dock reopen**: the View menu now lists **Project Explorer** and
  **Properties** (toggle, disabled outside the workspace); the collapsed-dock
  restore rails got visible contrast + clay hover in both themes (the rail
  existed but read as a hairline).
- Tests: switch CSS pin (clay engaged + longhands + no accent-color) and
  reopen/hint pins — desktop 46→48. The pin also caught the legacy shorthand.
- **Verification**: **151/151/0 · typecheck 0 · build 0** (baseline 149→151).
- PR #43 merged.

### 2026-12-15 — Input form simplification (shared fields + auto-regenerate)

- User spec: one shared concrete cover; shared bottom X/Y diameter+spacing behind
  a "Different X/Y reinforcement" toggle (default OFF); square-by-default
  "Footing size" behind a "Rectangular footing" toggle; Apply changes must
  auto-regenerate the design. Rules: shared applies to both directions, separate
  stays independent, mode switching never silently deletes entered values, and
  the detailing calculations are unchanged.
- Implemented in BOTH input surfaces (New Isolated Footing dialog + properties
  inspector) with the exact approved labels; shared controls write every field
  path they share through pure helpers in `properties-edit.ts`. Payload builders
  and the engine are untouched (`buildFootingInput` / `applyPropertiesDraft`
  diffs are UI-only) — rule 5. Inspector **Apply changes** now regenerates the
  artifacts right after the input revision is accepted.
- Tests: shared-field helper suite (rules 1–3, merged-input truth for rule 4) +
  form-simplification pins (labels, shared writes, auto-regenerate wiring,
  clean product strings) — desktop 38→46.
- **Verification**: **149/149/0 · typecheck 0 · build 0** (baseline 141→149).
- PR #42 merged.

### 2026-12-15 — Closed-shape edge fix (missing left line)

- User: "why there is not line in the left side??" (screenshot). Pixel evidence:
  the footing outline's right edge renders bright while the left edge zone is
  pure paper; top/bottom present — the support boxes lose their left edge the
  same way.
- **Root cause (systemic renderer bug)**: `SheetSvgView` rendered `closed: true`
  polylines as SVG `<polyline>`, which never draws the closing segment
  (last→first). Exactly one edge of every closed shape (footing outline,
  column/pedestal boxes, section cuts, soil bands) was silently un-stroked —
  always the left edge given the point order. Fill implicitly closes, so only
  the stroke vanished. PDF (`.closePath()`) and DXF closed polylines were
  correct; the QA replica drew `polygon`, masking the app bug (lesson: replicas
  must mirror renderer element semantics exactly).
- **Fix**: closed primitives render as `<polygon>`, open runs stay `<polyline>`.
  Regression pin in `styles-invariants.test.ts` (desktop tests 37→38).
- **Verification**: **141/141/0 · typecheck 0 · build 0** (baseline 140→141).
- PR #40 merged.

### 2026-12-14 — Column support-mark identity (dark + light)

- **User review**: "the column box feels very similar and hard to identify the
  column box so we need to fix that".
- **Root cause**: the plan's column box was filled `plan` = the aggregate
  speckle pattern (transparent between speckles) — the SAME surface as the
  footing poche, so the support vanished into it and the bars showed through,
  contradicting the code's own intent ("opaque supports over the bars — the
  column hides what passes under").
- **The approved design mock** (`design-reviews/12-footing-plan-view.png`,
  pixel-mapped): the column box is a **paper-filled knockout with a bright
  white (marker) border** that cleanly covers the bars beneath it. The PDF
  already rendered it that way (`drawSupport` = `fillAndStroke(paper, marker)`)
  — the workspace was the outlier.
- **Fix (workspace parity with design + PDF)**: `GraphicFill` gains `'paper'`
  (opaque paper knockout); `column-outline` fills `paper` + marker stroke; the
  pedestal outline now shares the support treatment (was `concrete-plan`
  speckle). Theme-correct by construction: dark = white frame on paper, light =
  near-black frame on paper.
- **Tests**: pins extended (no count change) — graphic-language asserts
  `column-outline.fill === 'paper'`; viewer-2d asserts the support box resolves
  to the paper knockout.
- **Verification**: **140/140/0 · typecheck 0 · build 0**. Repro renders (both
  themes) inspected: the column reads as its own solid mark over the bar grid.

### 2026-12-14 — Workspace annotation professionalism (dark + light)

- **User review (image-19)**: "fix the texts on the workspace like the
  annotations its not professional … for both dark and light mode".
- **Forensics (raw-pixel analysis + engine repro of the user's exact
  2400×2400 state)**: (1) the 02-mat chip's reference line ran straight
  through the COLUMN chip; (2) the A-A pill sat on the Y-chain dimension
  line; (3) leaders terminated in solid dots, polluting the end-on-steel dot
  language (PR #31); (4) chip label text sat at the chip's top edge (baseline
  math overhangs the box); (5) the workspace header still read `SCALE 1:25`
  against the standard 1:50 exports.
- **Fixes (geometry — theme-independent by construction)**: `SheetCallout`
  gains `leaderPathMm` — ISO 3766 reference lines route around other
  annotation boxes (≤2 kinks, deterministic corner candidates clear of the
  clearance band); the terminator is an ink arrowhead at the target
  (`GL_CHIP.leaderArrowMm`, `dotRadiusMm` removed from the language spec);
  dimension chain lines defer to end-of-build and break around chips/texts
  (`segmentsAvoidingTexts` now sees callout boxes — grid axes benefit too);
  chip label baseline centres the capitals on the chip (0.35 × textH below
  centre); sheet label default `1:50`.
- **Tests**: viewer-2d 5→6 (new: leader paths never strike annotation boxes,
  arrowheads at every target, chains break around pills) + graphic-language
  spec pin (dot terminator gone, `leaderArrowMm` = 46).
- **Verification**: **140/140/0 · typecheck 0 · build 0**. Repro renders
  (both themes) inspected: kinked leaders, centred chip texts, broken chain at
  the pill, arrowheads at targets, no leader dots.

### 2026-12-14 — Standard 1:50 export scale + experimental-wording drop

- **Goal (user)**: "drop the expermental wording plus make the export scale to
  standard 1 to 50 so it will only take a little space instade of taking the
  entire page but first do a very deep research on this to get the
  professional scaling".
- **Research first (ISO 5455:1979, current 2025)**: preferred scales are
  1:2/1:5/1:10/1:20/**1:50**/1:100/1:200/1:500/1:1000 (1/2/5×10ⁿ); 1:15 and
  1:25 are NOT preferred (intermediate scales only "in exceptional cases";
  §5.2 requires a scale large enough for clear interpretation). §4.1 puts
  "SCALE 1:X" in the title block. Practice: foundation plans 1:50
  (details 1:20), reinforcement drawings 1:20–1:50. ISO 3098 plotted text
  ≥2.5 mm (target 3.5 mm) → annotation furniture must be sized for the plot.
- **Scale correction (both engines)**: standard sheet scale = **1:50**; the
  plan keeps whitespace ("a little space") instead of enlarging to fill the
  page. PDF exports `pickSheetScaleDenominator` — prefer 1:50, step down the
  ISO ladder only when views do not fit, never up; designation is the plain
  ISO "1:N" (the "(fit)" label is gone). DXF model furniture doubled
  (titles 280 mm … dims/notes 150 mm) so a 1:50 plot reads 3.0–5.6 mm;
  hatch pattern scales doubled to match.
- **Wording drop**: the "EXPERIMENTAL DXF EXPORT" notice is deleted from the
  DXF text and every desktop surface (save-dialog filter "AutoCAD DXF",
  tooltip, toast, comments) — the gate is re-aimed at source input
  validation; the "Draft for engineering review" status and the PDF
  engineering-limitation notice stay.
- **Test pins**: `SCALE 1:50` title-block regex ×2, experimental strings
  inverted to absence, new scale-policy test (pdf 3→4), export-title cleanup.
  DXF overlap audits re-verify the doubled layout (zero collisions).
- **Verification**: **139/139/0 · typecheck 0 · build 0** (pdf 4). Repro
  renders inspected: PDF title block "SCALE 1:50" with the plan small at
  1:50; DXF text heights 150/170/220/280 mm = doubled furniture, composition
  clean.

### 2026-12-13 — Light-theme field hatching + explorer caret (review)

- **Goal**: (1) some dropdown fields showed a dense zigzag behind the value in the
  light theme (Concrete/Steel MPa selects in the properties inspector); (2) the
  project explorer folder carets were tiny text glyphs — use the professional
  chevron like the properties panel.
- **Root cause (1)**: CSS cascade — `:root[data-theme='light'] input/select/textarea`
  used a `background` **shorthand** (`background: #ffffff`), which resets
  `background-repeat` to `repeat` and `background-size` to `auto`; a later
  `:root[data-theme='light'] select` rule re-added only the 10×6px chevron
  image → the chevron **tiled across the whole field** = the zigzag. Dark theme
  was unaffected (the reset rule is light-only).
- **Fix (1)**: the light field rule now uses `background-color` (longhand), the
  redundant single-chevron override is removed — light selects take the shared
  select spec (chevron + divider, sized, `no-repeat`), identical structure to
  dark. `.form-field select` behavior unchanged.
- **Fix (2)**: explorer folder caret = the inspector's 11×11 round-cap chevron
  SVG in clay, rotated to point right when collapsed / down when open (140ms
  transition), in an 18px hit area (was a 9px text '▸' in a 14px box).
- **Verification**: cascade traced rule-by-rule; **15 pkgs · 138/138/0** (desktop
  37 — two new renderer style-invariant tests pin the longhand rule + chevron
  caret) · typecheck 0 · build 0. Counts 136 → 138.

### 2026-12-13 — Presentation polish (review defects 1–6)

- **Goal**: presentation defects from the user's review — PDF drafting lines dashed
  instead of solid; no shape glyph beside the shape name; some text over text/lines;
  column construction line indistinguishable; Axumatic-brand schedule styling missing
  in PDF/Excel; confusing overlapping lines/text.
- **Changes**:
  1. **Solid drafting lines**: PDF plan/section drafting strokes solid; the only
     chain line kept is the grid axis (drafting convention). Legend note explains
     chain = grid axis.
  2. **Shape sketch glyph** (zero module-engine changes): rows already carry BS 8666
     shape code + outer legs + bend angles; one derivation (sort legs long→short →
     main + hooks; 2 bends = U, 1 = L, 0 = straight) feeds three renderers —
     inline SVG (app schedule), PDFKit vector strokes (schedule + BBS), embedded
     56×32 PNG via a pure-JS encoder (Excel, `node:zlib`). BBS cells glyph-only,
     name in its own column.
  3. **No overlaps**: PDFKit `lineBreak:false` + `width` STILL WRAPS (root cause of
     the schedule ghosts) — replaced with explicit two-line headers (name + unit),
     `fitLine` ellipsis, precomputed widths; page-1 chips re-banded (X chips above,
     element top-right, Y chips right band, starter bottom-left), A-A pills at cut
     height with short stubs clear of dimension values, soil band contained to
     member-free zones (never under text/geometry), level tags on paper chips.
     viewer-2d no-overlap law keeps every label/chip in its own band (regression
     caught a pill/dim-text collision during this change and is now pinned).
  4. **Column own tone**: `column-outline` mark layer (marker tone) — visible in
     both themes, white/clay per theme; plan fill stays poche.
  5. **Branded schedules**: PDF page 2 — ink header band with in-cell units,
     zebra rows, hairline grid, accent rule under titles, totals line
     (TOTAL MASS · TOTAL BARS · TOTAL LENGTH). Excel — ink/paper/accent/zebra
     ARGB palette, frozen header rows, content-fitted widths, shape glyph column
     (embedded PNG), totals rows on accent fill.
  6. **Wording**: export notice clarified — “Model-generated structural drawing for
     coordination and construction use…”, no internal phrasing.
- **Verification**: repro PDF renders rasterised + zoom-inspected (solid lines, chip
  bands, glyph+name, totals line, contained soil); app plan replay both themes;
  **15 pkgs · 136/136/0** (module 32 · excel 3 — two new regression tests: schedule
  rows carry sketch data; workbook branding + embedded glyph image) · typecheck 0 ·
  build 0. Exact counts change 134 → 136.

### 2026-12-13 — DXF cut hatching (HATCH entities)

- **Goal**: P2 — HATCH entities in exported DXF, sections only: concrete `AR-CONC`
  (ISO_PATTERN 45° lines + aggregate dot lines) on footing/pedestal/column and
  `EARTH` soil stipple around members below ground level + solid blinding fill.
- **Implementation** (`packages/exchange/dxf/src/index.ts`): two new layers
  `S-CONC-PATT` (ACI 8) / `S-SOIL-PATT` (ACI 33) per NCS `PATT` convention;
  `HatchDefLine` pattern data written mm-corrected (ISO data is inches × 25.4,
  further × pattern scale — legend lines therefore carry 6.35 · 4.7625 · 2.38125
  mm-based values); soil = underlay band (ground width + 400 each side, down to
  the base − 150) minus member islands (footing, pedestal, blinding) via exact
  parity fill; non-associative loops, external + derived flags, seed points;
  soil `styleFlag 0` odd-parity. Construction detail: band top sits 0.25 mm
  below ground level and island tops clip exactly at ground level (strictly
  interior loops — see findings).
- **Findings (FACT/INFERENCE)**:
  1. ezdxf's matplotlib pattern rendering of multi-loop hatches is
     **nondeterministic** (same file, same process: 5 renders → leaking
     segments 9166/4360/1880/0/6016; `jiggle_origin` randomises per draw).
     Rendered "leaks" are an ezdxf preview artifact, NOT file content — proven
     by process-of-attribution runs (soil-only leak follows the soil band).
     The DXF file semantics were verified deterministically instead: exact
     loop dumps + a shapely parity reference render
     (`design-reviews/dxf-hatch-reference.png`) showing the intended fill.
  2. `styleFlag 1` (OUTERMOST) is non-portable: ezdxf's
     `rendering_paths()` drops default-flagged boundary loops and floods
     islands. Odd parity (style 0) is the portable, spec-default semantics —
     kept.
  3. A poked island loop (breaking out of the band to escape edge tangency) is
     **parity-broken**: the poke region lies inside exactly one loop → gets
     filled. Rejected. Final construction keeps every island strictly inside
     the band (0.25 mm top margin) so parity is exact in every CAD kernel.
  4. Anchor point coordinates in mm (kernel jiggle measured at ~1e-9, safe).
- **Verification**: `pnpm test` 15 packages **134/134/0** (dxf 5 → 6: one new
  hatching test asserting `HATCH` count + `S-CONC-PATT`/`S-SOIL-PATT` records
  + pattern names) · `pnpm typecheck` 0 · `pnpm build` 0 · `auditDrawing()`
  read-back findings 0 on the QA dump. Reference render
  `design-reviews/dxf-hatch-reference.png` (deterministic parity witness).
- **Still open**: real-AutoCAD rendering check (P1.2) remains the target-CAD
  gate — ezdxf previews prove nothing about AutoCAD's pattern engine.


### 2026-12-13 — PDF deliverable: design-cloned sheet presentation (P2b)

- Exported PDF page 1 now speaks the workspace sheet's graphic language in the **light
  (print-ready) variant** (user's choice): warm-white paper `#F7F6F2`, ink `#2B2724`, clay
  accent `#DF895E`, clay mains `#B85F38` / ink distributions, dashed top mats, end-on leg dots
  per bar shape (U = both run ends, L = staggered, straight = none) with section leg stubs,
  deterministic aggregate speckle poche, opaque column/pedestal, chain-dot grid axes + bubbles,
  cream callout chips with leaders and junction dots (opaque chips cover crossing lines),
  clay A-A pills with short stubs, soil hatch + GL/TOF level markers, and sheet-style view
  titles (`PLAN — F1 · 400 mm · C25` + clay underline + `SCALE 1:N` + `CONCRETE … · REBAR … ·
  ETHIOPIAN STANDARD`, steel grade threaded from the schedule rows). The ISO frame, 38 mm title
  block, legend/notes, schedule pages, notices and PDF metadata are unchanged deliverable
  requirements. Palette values are mirrored locally (this adapter never imports the
  graphic-language module).
- PDF bugs caught in render QA and fixed: grid bubbles were sized in model millimetres (giant
  paper-filled discs hid the plan); `align: 'center'` without a width detaches PDFKit text from
  its anchor (dimension values now centred by measured string width); section level text
  collided with the view's SCALE line (moved below the profile).
- **Verification**: `pnpm test` 15 packages **133/133/0** · `pnpm typecheck` 0 · `pnpm build` 0 ·
  render QA `design-reviews/pdf-p2b-page1.png`.

### 2026-12-13 — Plan annotation layout polish (review observations)

- **Doubled dashed annotation lines**: the section cut runs along grid axis 1, and both the grid chain-dot line and
  the cut chain were drawn on the same line. The chain now appears only for an off-grid cut (eccentric column);
  on-grid, the grid axis's line + the view arrows + the A-A marks identify the cut.
- **Exported PDF dimension values were left-anchored** at the dimension midpoint (PDFKit's default) — now centred
  over the dimension via measured string width.
- **Section-reference pills**: were placed diagonally far from the cut with long leaders that swept across the chip
  and dimension bands and collided with the callout chips. They now sit high on the plan's sides, tied to the
  cut-line ends by short direct stubs (the sample sheet's section-callout language).
- **Column / pedestal ("opening") dimension values sat inside the support outline** (on the column edges, over the
  square, cut line and leaders). Interior dimensions now step clear of the measured feature with extension lines
  from the measured edge and the value between line and feature.
- **Callout leaders** now attach to the group's bar nearest its chip band (previously the farthest bar, so leaders
  swept the whole plan). The annotation no-overlap test gained interior (column) dimensions.
- One review note (`M1500-1` dashed annotation) could not be matched to anything visible in the review images;
  the doubled dashed annotation lines above were the nearest visible defect. Please re-point if this refers to
  something else.
- **Verification**: `pnpm test` 15 packages **133/133/0** · `pnpm typecheck` 0 · `pnpm build` 0.

### 2026-12-13 — Footing bar shapes + plan symbol correctness (research-led)

- **Issue** (`design-reviews/review-2026-12-13-plan-dots.png`): plan end dots were drawn at every bar end, implying
  upturned legs even when the steel runs flat. Per the plan symbol convention the solid end dot is the END VIEW of the
  bar's upturned leg; flat bars carry **no** dots. Additional request: real footing bars are often bent (U-shape / other
  shapes), especially in Ethiopian practice — research that practice, then extend the system.
- **Research (Ethiopia / region)**: Ethiopian code basis is **EBCS-2:1995** (§6.5 footings, §7.1 detailing — bending of
  bars and anchorage) and its successor **ES EN 1992-1-1:2015** (Ethiopian Eurocode 2; §8.3 mandrel diameters Table 8.1N
  = 4φ ≤ 16 mm / 7φ > 16 mm, §8.4 + Fig 8.1 bend/hook geometry). Regional reinforced-concrete practice guides (Egyptian
  university standard of practice, used across the region) detail footing bottom mats as **U-shape** or **L-shape** bars:
  L-bars (single 90° vertical leg) are placed **staggered** (legs alternating between adjacent bars) when the design bond
  stress is low (< 10 kg/cm²), U-bars (both legs up) when higher; a second criterion uses the footing projection
  `(A−a)/2 < 60φ` to prefer U-bars. **Scheduling** follows **BS 8666:2020** shape codes: **00** straight, **11** L-bar
  (one bend), **21** U-bar (two 90° bends the same way).
- **Modelled** — the engineer (not the app) chooses the shape: input `barShape` = `'straight' | 'u-bar' | 'l-bar'` for all
  four mat groups + starters, with `hookHeightMm` as the leg height (required for bent shapes, contradiction-checked for
  straight). Selection criteria are deliberately **not** implemented (they need bond-stress/geometry judgement = CAE
  scope, contrary to the mission). Schedule shape codes 00 / 21 / 11 (BS 8666:2020 + SES 135).
- **Plan symbol language (fixed)**: end dots appear **only** where the bar turns out of the plane — U-bars: both run
  ends; L-bars: one dot per bar at the leg end, with legs staggered bar-by-bar; straight: none. Section views gained the
  vertical leg stubs (top-mat legs turn down, matching the long-standing TEST 1.6 language).
- **Payloads**: `matLayers[].barShape`, `sections[].inPlaneBars.{barShape, legEnds}`, schedule rows `shapeCode`, BBS rows
  `shapeCode` + shape geometry (`outerPolylineMm` / `outerLegLengthsMm` / `bendAnglesDeg`, staggered L geometry), scene
  3D `rebarBars[].centerlineMm` now carries the actual staggered bend geometry (centre-line length per BS 8666 formulas).
- **UI**: each reinforcement block has a Shape selector (Straight / U-bar / L-bar) + End-leg height; DXF callouts carry
  `U-HOOKS h` / `L-LEG h (STAGGERED)`.
- **Verification**: `pnpm test` 15 packages **133/133/0** (two new tests: module shape validation; e2e U/L planning,
  shape codes, staggered 3D/plan geometry) · `pnpm typecheck` 0 · `pnpm build` 0.

| Date | Step | Result | PR | Verification |
|---|---|---|---|---|
| 2026-12-11 | System audit published; baseline recorded | this document | — | 15 pkgs · 118/118/0 · typecheck 0 · build 0 |
| 2026-12-12 | P0.1 DXF export end-to-end: File menu + sheet-toolbar Export DXF… action, save dialog with `{MARK}-plan-rev{N}.dxf` default, provenance title block (project/element/revision/status/generation/build + limitation & experimental notices), export records persisted per project with outdated marking in the properties panel, repositories metadata key/value accessors | shipped | #25 | 15 pkgs · 124/124/0 · typecheck 0 · build 0 |
| 2026-12-12 | P1.1 professional DXF drafting quality (research-led per ISO 3766 marking, ISO 7200 title block, CADD dimensioning rules): target-CAD safe text (printable ASCII + %%c/%%d/%%p — fixes "?" characters in AutoCAD), bar callouts outside the plan on ISO 3766 reference lines with arrowheads, chained dimensions (small inside / overall outside, text above the line), grid axis bubbles, section cut marks with sight arrows, section level tags (TOF/GL/BOF/BLINDING), wrapped general notes + DO NOT SCALE, ISO 7200 title block (owner/dwg no/title/rev/scale/sheet/date/created/checked/approved/status/doc type); regression tests assert printable-ASCII-only entity text and zero text/plan or text/text overlaps | shipped | #26 | 15 pkgs · 125/125/0 · typecheck 0 · build 0 |
| 2026-12-12 | P2 sheet presentation cloned from the reviewed structural-sheet sample (`design-reviews/2d-structural-plan-sample.png`, archived with this change), selectively adapted with brand clay as the single accent: theme palettes in graphic-language (light/dark paper + ink, accent `#DF895E` identical in both, resolver keeps bar families theme-invariant), sheet furniture (top-left title + accent underline + SCALE subtitle, outer frame, banner PROJECT/SHEET/SCALE + accent sheet-code box with auto-fit cells), grid centre-line axes with hollow end bubbles (reference lines break around text), accent section-reference pills, ▽ level markers (GL/TOF) in cut views, plain-concrete = SOLID accent poche in cut, family-coloured bar end dots; viewer-2d no-overlap law extended over all new annotation; `DESIGN_RULES.md` restored (design law + sheet vocabulary) | shipped | #27 | 15 pkgs · 129/129/0 · typecheck 0 · build 0 |
| 2026-12-12 | P0.2 PDF export end-to-end (same FILE-005 lifecycle as DXF): `deliverables:export-pdf` → save dialog `{MARK}-plan-rev{N}.pdf` → drawing sheet + reinforcement/BBS schedules PDF via `@axumatic/exchange-pdf` (provenance title block, BBS method + rounding disclosure from preferences), export records (`kind: dxf \| pdf` coexist) persisted per project with outdated marking on input change, File menu + sheet-toolbar "Export PDF" actions, format label in the records panel | shipped | #28 | 15 pkgs · 130/130/0 · typecheck 0 · build 0 |
| 2026-12-13 | Workspace sheet cloned to the plan-view UI design (`design-reviews/12-footing-plan-view.png` + review screenshot `image-12.png`, archived): removed the box (card/frame/caption) and the PROJECT/SHEET/SCALE banner per review; design object language — main bars clay `#DF895E` (light `#B85F38`), distribution + starter steel warm white `#DFD2C8` (light ink `#2B2724`), aggregate-speckle plan poche over pane paper `#17100C`, cream callout chips with dark ink, clay section pills with dark fill, white column marks and family bar-end dots; fixed UI header at the pane top-left (title + clay underline + SCALE + `CONCRETE … · REBAR … · ETHIOPIAN STANDARD`); viewer-2d sheet furniture removed (title fields moved to UI); family colours resolve per theme with the dark token canonical; light theme adapted on paper; regression tests updated (no banner/frame furniture) | shipped | #30 | 15 pkgs · 131/131/0 · typecheck 0 · build 0 |
| 2026-12-12 | P0.3 Excel export end-to-end (same FILE-005 lifecycle): `deliverables:export-xlsx` → save dialog `{MARK}-reinforcement-schedules-rev{N}.xlsx` → 3-sheet reinforcement-schedule + BBS workbook via `@axumatic/exchange-excel` (cut-length method label, summary + rounding notes from preferences and row totals, provenance in the workbook), export records `kind: dxf \| pdf \| xlsx` in one persisted list with outdated marking, File menu + sheet-toolbar "Export Excel" actions | shipped | #29 | 15 pkgs · 131/131/0 · typecheck 0 · build 0 |
| 2026-12-13 | Presentation polish (review fixes 1–6): PDF drafting lines solid (grid chain kept); BS 8666 shape sketch glyph beside the shape name in app + PDF + Excel schedules (one derivation, three renderers); PDFKit wrap ghosts fixed (two-line headers + fitLine ellipsis), chip/pill/soil-band collision re-layout, A-A pills at cut height; column own `column-outline` mark tone; Axumatic-branded PDF/Excel schedule styling (ink headers, zebra, totals line, embedded glyph PNGs, frozen panes); clarified export notice | shipped | #35 | 15 pkgs · 136/136/0 · typecheck 0 · build 0 |
| 2026-12-13 | Light-theme UI fixes: select fields no longer tile the chevron (background shorthand reset `background-repeat` — now `background-color` longhand + shared select spec); project explorer carets restyled as the properties-panel chevron (clay SVG, 18px hit area) | shipped | #36 | 15 pkgs · 138/138/0 · typecheck 0 · build 0 |

## Standing conventions

- Every implementation step updates **this document** (roadmap status + step
  log + verification counts) in the same change.
- Deliverables stay marked **experimental** until verified in target CAD;
  **no DWG claims** in product surfaces.
- Product strings never carry internal codes, task ids, or process vocabulary.
- One step at a time: plan → implement → verify → record → report.
