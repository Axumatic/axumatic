# ADR-0004: Clean-Room Synthesis of MIT Geometry and Rebar Detailing Primitives (`OD-004`)

- **Status:** Accepted
- **Date:** 2026-12-09
- **Relates to:** `OD-004` (Isolated-footing supported cases & shared geometry core)
- **Sources:**
  - `IPedrax/BIMCraft` (`MIT OR Apache-2.0`, Rust `crates/core/src/{rebar.rs,steel.rs,reinforce.rs}`)
  - `Pravin-surawase/structural_engineering_lib` (`MIT`, Python `codes/is456/footing/detailing.py`)
  - `What Is Axumatic/Axumatic_V1_Product_and_Engineering_Specification.pdf` (Sections 4–10, 17–18)

## Context

Rather than inventing 3D local coordinate frames, reinforcement bar distribution math, anchorage bend envelope checks, canonical bar-mark deduplication, and 3D rebar tube mesh generation from scratch, we audited open-source structural detailing engines to identify mathematically sound, permissively licensed (`MIT`) geometric algorithms while filtering out code-specific strength rules or oversimplified bend approximations.

## Decision

`@axumatic/engineering-geometry` and downstream detailing modules will implement clean-room TypeScript adaptations of the verified geometric patterns below, with full license attribution recorded in `THIRD_PARTY_NOTICES.md`:

### 1. Patterns Adopted & Adapted from `IPedrax/BIMCraft` (`MIT OR Apache-2.0`)

- **Orthonormal Local Element Frame (`Frame3D { o, a, b, c }`):**
  - Transforms local `(u, v, w)` coordinates in `mm` to global `(x, y, z)` coordinates (`o + u·a + v·b + w·c`) and projects global points back to local coordinates cleanly.
- **Stacked Orthogonal Mesh Layer Offsets:**
  - Explicit Z-elevation calculation for bottom/top X and Y reinforcement layers (`clearCover + lowerPhi + upperPhi / 2`) preventing physical bar-layer interpenetration in 2D sections and 3D cages.
- **Reversal-Invariant Canonical Bar Shape Key (`barShapeKey`):**
  - Normalizes polyline segment lengths, bend angles, mandrel diameter, and bar diameter in both forward and reversed traversal order and chooses the lexicographically canonical signature so identical physical bars receive deterministic bar marks (`N1..Nn` or `01..nn`).
- **3D Swept Rebar Centerline & Tube Mesh Tessellation:**
  - Generates filleted 3D centerline polylines (inserting circular bend arcs of centerline radius `r_c = r_i + Ø/2` at interior vertices) and sweeps radial cross-sections into deterministic vertex/index buffers ready for `@axumatic/viewer-3d`.

### 2. Patterns Adopted & Adapted from `Pravin-surawase/structural_engineering_lib` (`MIT`)

- **First-to-Last Bar Centerline Span & Uniform Distribution:**
  - Available centerline span along member dimension $W$ with end clear covers $c_{\text{start}}, c_{\text{end}}$ and bar diameter $\phi$:
    $$S_{\text{avail}} = W - c_{\text{start}} - c_{\text{end}} - \phi$$
  - Given engineer-specified center-to-center spacing $s > 0$, bar count is $n = \lfloor S_{\text{avail}} / s \rfloor + 1$ (minimum $2$ when $S_{\text{avail}} \ge 0$), centered symmetrically within the member so actual edge cover $\ge$ specified minimum cover, or placed at exact equal pitch $S_{\text{avail}} / (n - 1)$ per selected placement mode.
- **Rectangular Footing Central-Band vs. Outer-Band Zoning (Zero Duplicate Boundary Bars):**
  - For rectangular footings with aspect ratio $\beta = L / B > 1$, supports partitioning total transverse bars into a central band of width $B$ using band fraction $\gamma = \frac{2}{\beta + 1}$ and two symmetric outer bands of width $(L - B)/2$ each, ensuring central-band edge bars are **never duplicated** in adjacent outer bands.
- **Exact Mandrel Tangent & Vertical Envelope Fit Checks:**
  - With inner mandrel radius $r_i = D_m / 2$ and centerline bend radius $r_c = r_i + \phi / 2$:
    - Horizontal straight run between bend tangents: $L_{\text{tangent}} = W - c_{\text{start}} - c_{\text{end}} - \phi - 2 r_c \ge 0$.
    - Vertical hook envelope check for 90° upturned/downturned hooks of outer leg $L_{\text{hook}}$: $L_{\text{hook}} \le H - c_{\text{bottom}} - c_{\text{top}}$ (accounting for layer vertical offset).
- **Strict Separation of Missing Inputs (`HOLD` / Incomplete) vs. Geometric Fit:**
  - Missing required parameters never trigger silent fallback defaults.

### 3. Strictly Excluded Upstream Logic

- **No `IS 456` / `IS 2502` Strength Checks or Beam-Only `0.5d` Approximations:** All Indian-code flexural/shear design checks in `structural_engineering_lib` and its beam-only `bbs.py` (`0.5*d` bend deduction) are excluded.
- **No Unbent-Sum Cut Lengths:** `BIMCraft`'s simplified unbent segment sum in `rebar::length` is replaced by ADR-0005's explicit mandrel centerline arc and `2Ø` bend-deduction methods.

## Consequences

- `@axumatic/engineering-geometry` provides pure, deterministic, unit-tested 2D/3D vector math, `Frame3D`, filleted bar paths, mandrel fit checks, uniform + rectangular band bar layout generators, canonical shape keys, and 3D tube mesh builders with zero external runtime dependencies.
