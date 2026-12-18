# AXUMATIC — Design Rules (binding law)

Governing design law for every pixel and every line Axumatic draws. Drawings
and UI implement these rules exactly; nothing here is decorative. New vocabulary
is ADDED to these registries — existing entries never change meaning.

References: `Branding/` (assets, pushed design `7b4f29e`) ·
`design-reviews/axumatic-2d-graphic-language-study-01.png` (2D language) ·
`design-reviews/2d-structural-plan-sample.png` (sheet presentation) ·
`packages/visualization/graphic-language/src/index.ts` (machine-readable source
of truth for the drawing vocabulary).

## Brand

- Wordmark `AXUMATIC` — always UPPERCASE.
- Brand accent (clay) `#DF895E` — exact value everywhere it appears as an
  accent surface: CTA fills, engaged states, sheet underlines, sheet-number box,
  section pills, plain-concrete poche. The clay may be darkened for TEXT on
  light surfaces (`--ax-clay: #a85527` in the light theme) but accent GRAPHICS
  use `#DF895E` in BOTH themes (brand exactness).
- Assets from `Branding/` are used directly. Never redraw or fake them.
- No PNG chrome: controls are rendered as real UI, not picture boxes.

## Application chrome

- True maximized 16:9 workspace; fixed frame, no page scrolling; section
  sub-tabs switch content.
- Light theme is first-class (mirrors of every dark treatment).
- Typography: `--font-ui`; annotation text on drawings uses the annotation
  family. Values and dimensions are tabular where aligned.
- Product strings are professional: standard notices are fine; no internal
  process wording (task/PR/phase identifiers, workflow vocabulary) anywhere in
  code, UI, backend or exports (regression-tested).
- **Checkboxes are compact switches** (rounded track + sliding thumb, real UI):
  **engaged = brand clay `#DF895E`** in both themes (brand: clay for engaged
  states), off = neutral track. Mode toggles (controls that reveal or replace
  fields) carry a short hint line stating what changes when they are off.
  Collapsed dock restore rails are clearly visible labels with clay hover —
  every collapsible panel is reopenable from the View menu.

## 2D graphic language (Study 01 — governs plan & cut)

1. PLAN = outlines + object geometry + rebar lines. Concrete in plan is a
   SOLID fill — never hatched.
2. HATCH = cut materials only: concrete cut = sparse aggregate marks; soil cut
   = light diagonal hatch.
3. Colour supports identification; linework and symbols stay monochrome
   readable (chips white with ink borders; families separated by luminance too).
4. Bar colours are identical in every view — cut dots included — and in both
   app themes: `rebar-x #F97316`, `rebar-y #2563EB`, `rebar-starter #B98415`.
5. Materials (light palette): plan concrete `#D9DCDE`, cut concrete `#DEE1E3`
   + aggregate `#5A6470`, soil `#F6E7C8` + `#C9A86B`, outline `#1F2A37`.
6. Line weights (px, non-scaling): rebar 2.4 · outline 2.0 · construction 1.3 ·
   annotation 1.1.

## Sheet presentation language (workspace sheets — both themes)

Adapted from `design-reviews/2d-structural-plan-sample.png`: the sample teaches
HOW to identify, align and colour objects; AXUMATIC colours them with the brand
clay. Selective by design — a legend column is not part of the vocabulary.

- **Paper + ink invert with the app theme; the accent does not.**
  Dark: paper `#0E0F11`, ink `#E8EAED`, muted `#9BA4AE`.
  Light: paper `#F7F6F2`, ink `#1F2A37`, muted `#6E7A87`.
  Accent `#DF895E` and `on-accent #FFFFFF` in both.
- **Titles**: top-left sheet title (bold) + solid ACCENT underline + `SCALE n`
  subtitle (muted). Exactly one title per sheet — views carry no duplicate
  in-view heading.
- **Banner** (bottom strip, full sheet width): `PROJECT :` | `SHEET :` |
  `SCALE :` cells + an ACCENT sheet-code box (white text, e.g. `F1 / PLAN`).
  Unknown values stay blank — never invented. Long values auto-fit the cell.
- **Frame**: thin ink border around content + furniture (open edges — never a
  filled rect).
- **Identify — material poche in cut**: reinforced concrete = aggregate poche
  (theme fill + marks); PLAIN (unreinforced) concrete = SOLID ACCENT poche
  (the branding colour); soil = hatch/stipple; plan concrete = solid theme fill.
- **Align — grid**: centre-line (dash-dot) axes through the column with hollow
  end bubbles (letter = vertical axis, number = horizontal axis). Reference
  lines break around annotation text — they never strike through it.
- **Section references**: ACCENT pills (rounded, e.g. `A-A`) at the cut ends,
  leader + junction dot at the cut; cut chain + sight triangles remain.
- **Rebar identity**: continuous family-coloured lines + a family-coloured dot
  at every bar end; callout chips carry the family ink (accent pills = accent).
- **Levels**: ▽ triangle marker + level tag (`GL -300`, `TOF -150`, …) beside
  the level line in cut views.
- Every annotation stays in its own band — the no-overlap test is law.

## Deliverables (exports)

- Exported files follow professional CAD conventions (dimensioning per
  ISO 3766:2003 Cl 6.2/7.2(e)/7.3(e); title block per ISO 7200; reinforcement
  schedule per BS 8666:2020; mandrels per ES EN 1992-1-1:2015 /
  CES 149:2015 Table 8.1N; grades per CES 101 / ISO 6935-2). No overlapping
  text or geometry; ASCII-safe text with `%%` codes in DXF.
- Ethiopian catalog data stays separate from generic defaults.

## BBS shape identity (BS 8666:2020)

- Every scheduled bar shows its **BS 8666 shape code** (`00` straight, `11`
  one 90° bend, `21` two 90° bends / U) attributed as `BS 8666 shape NN` in
  the app, PDF and Excel schedules.
- Bending dimensions are lettered along the bar's scheduled legs in order
  (`A`, `B`, `C`, …) and the **free dimension** — the one absorbing
  fabrication tolerances (BS 8666 Table 5 formulas / 8.1.3) — is printed in
  parentheses: shape 11 → `(B)`, shape 21 → `(C)`, straight (00) → single `A`
  with no parentheses. Text form: `A=450, B=1200, (C)=450`.
- The schedule shape sketches (app SVG, PDFKit vectors, Excel PNG) carry the
  same letters next to their legs; the free dimension keeps its parentheses on
  the sketch too. Letters follow leg order on every surface — never reorder
  legs to match a letter.
- **Shape editing parity (form ↔ Properties)**: both surfaces manage bar shapes
  with identical vocabulary ("Straight", "U-bar (90° legs, both ends)",
  "L-bar (90° leg, staggered)", "Bent 90° at bottom") and identical semantics:
  the end-leg height applies only while the shape is not straight — switching
  to straight removes the leg key from the stored input; optional sections
  (top mat, starter bars) are never fabricated by the inspector; legacy records
  without a shape key resolve exactly like the engine (positive leg → U-bar).
