# ADR-0005: Standards Attribution, Mandrel Diameter Provisions, and Bar Bending Schedule (BBS) Cut-Length Methods (`OD-004`)

- **Status:** Accepted (Updated in Step 1.1 Readiness Hardening)
- **Date:** 2026-12-09
- **Relates to:** `OD-001`, `OD-004`, `ADR-0002`, `ADR-0004`
- **Verified Primary Standard Provisions:**
  - **`ISO 3766:2003` / `ES ISO 3766` (*Construction drawings — Simplified representation of concrete reinforcement*):**
    - **Clause 6.2:** Mandrel diameters/radii are *inside* dimensions; all other bending dimensions ($a, b, c, \dots$) are *outside* dimensions; mandrel diameter/radius must be stated on the drawing and bar schedule.
    - **Clause 7.2(e) & Clause 7.3(e):** Requires the bar schedule to specify cutting length in `mm` or `m` and **explicitly state whether the length is calculated on the basis of outside dimensions (*Method A*) or the centreline (*Method B*)**, including whether any bend/hook correction has been applied. *(Note: `ISO 3766:2003` defines representation, shape coding, and schedule disclosure rules; it does **not** mandate a single universal cut-length formula.)*
  - **`CES 149:2015` / `ES EN 1992-1-1:2015` (*Design of Concrete Structures — Part 1-1: General rules and rules for buildings*):**
    - **Clause 8.3(1)P:** Minimum mandrel diameter $\phi_{m,\min}$ is required to avoid bending cracks in the bar and failure of concrete inside the bend.
    - **Clause 8.3(2) & Table 8.1N:** Recommended minimum mandrel diameter to avoid damage to non-welded bars and wire: **$\phi_{m,\min} = 4\phi$ for $\phi \le 16\text{ mm}$** and **$\phi_{m,\min} = 7\phi$ for $\phi > 16\text{ mm}$**.
    - **Clause 8.3(2) (Welded Reinforcement):** Welded reinforcement and fabrics bent after welding require larger mandrel diameters (`Table 8.1N` welded provisions: $5\phi$ or $20\phi$ depending on weld distance from bend) and **must not** silently default to $4\phi / 7\phi$.
    - **Clause 8.3(3) (Concrete Failure Inside Bend):** Mandrel diameter need not be checked for concrete failure if proper anchorage/cross-bar conditions are satisfied (e.g., anchorage required $\le 5\phi$ beyond end of bend, bar not positioned at edge plane, and cross bar $\ge \phi$ inside bend); otherwise $\phi_m$ must be increased according to bearing stress Expression `(8.1)`. *(Note: `CES 149:2015` / `ES EN 1992-1-1:2015` is a structural concrete design and detailing standard, **not** a dedicated BBS cut-length calculation standard.)*

## Context

An earlier draft loosely referred to "ES ISO 3766 / CES 149 cut-length method" as if both standards prescribed a single cut-length equation and as if $4\phi / 7\phi$ applied unconditionally to all bends. Engineering readiness review identified that:

1. `ISO 3766:2003` Clause 7.2(e)/7.3(e) governs **schedule representation and disclosure** (requiring declaration of outside-dimension *Method A* vs. centreline *Method B* and bend corrections), whereas exact neutral-axis arc geometry is pure circular-arc kinematics parameterized by an approved inner mandrel diameter $\phi_m = 2 r_i$.
2. `ES EN 1992-1-1:2015` (`CES 149:2015`) Clause 8.3, Table 8.1N provides the **recommended minimum mandrel diameters ($4\phi$ for $\phi \le 16\text{ mm}$, $7\phi$ for $\phi > 16\text{ mm}$)** solely to prevent steel damage in non-welded ribbed bars (`400–600 MPa`), subject to national provisions, welded-bar restrictions, and Clause 8.3(3) concrete bearing conditions.
3. The $2\phi$ per $90^\circ$ bend deduction is a **selected shop/detailing convention** commonly used on site, not a normative clause of `ISO 3766` or `CES 149`.

## Decision

### 1. Explicit Mandrel Source & Applicability Scope

- `@axumatic/engineering-geometry` **never invents or assumes a mandrel diameter internally** — `innerMandrelRadiusMm` ($r_i = \phi_m / 2$) is a mandatory explicit input parameter on every bend calculation, fit check, and 3D bar path.
- In `@axumatic/engineering-units` and versioned `RulePack` definitions (`@axumatic/engineering-domain`), the `4Ø` ($\phi \le 16\text{ mm}$) / `7Ø` ($\phi > 16\text{ mm}$) helper is explicitly documented and typed as **`ES EN 1992-1-1:2015` (`CES 149:2015`) Clause 8.3(2), Table 8.1N — Non-Welded Bars Only (Steel Bendability Minimum)**, with explicit flags rejecting automatic application to bent welded reinforcement and surfacing advisory provenance that Clause 8.3(3) concrete bearing inside bends remains under engineer responsibility.

### 2. Dual Explicitly Labeled BBS Cut-Length Calculation Modes

In compliance with `ISO 3766:2003` Clause 7.2(e)/7.3(e), Axumatic supports two deterministic cut-length calculation modes via `UnitAndDraftingPreferences.bbsCutLengthMethod`:

#### Mode 1 — `'mandrel-centerline-arc'` (Default — Exact Neutral-Axis Centerline Geometry, `ISO 3766:2003` Clause 7.2(e) Method B)

Given $m$ outside-to-outside leg dimensions $L_1, \dots, L_m$ (`ISO 3766:2003` Clause 6.2), $m - 1$ interior deflection angles $\alpha_k \in (0, \pi)$ (`rad`), nominal bar diameter $\phi$, and approved inner mandrel radius $r_i = \phi_m / 2$ (centerline bend radius $r_c = r_i + \phi/2$):

- **Outside corner tangent setback per bend side:**
  $$t_k = (r_i + \phi)\tan\!\left(\frac{\alpha_k}{2}\right)$$
- **Neutral-axis circular arc length at bend $k$:**
  $$s_k = \left(r_i + \frac{\phi}{2}\right)\alpha_k$$
- **Exact Centerline Cut Length:**
  $$L_{\text{cut}} = \sum_{j=1}^{m} L_j - \sum_{k=1}^{m-1} 2(r_i + \phi)\tan\!\left(\frac{\alpha_k}{2}\right) + \sum_{k=1}^{m-1} \left(r_i + \frac{\phi}{2}\right)\alpha_k$$

*(Note: For a $90^\circ$ bend with $\phi_m = 4\phi \Rightarrow r_i = 2\phi$, exact neutral-axis deduction is $2(3\phi) - \frac{\pi}{2}(2.5\phi) = (6 - 1.25\pi)\phi \approx 2.073\phi$; for $\phi_m = 7\phi \Rightarrow r_i = 3.5\phi$, exact deduction is $2(4.5\phi) - \frac{\pi}{2}(4\phi) = (9 - 2\pi)\phi \approx 2.717\phi$. Compare `BS 8666:2020` Table 5 Shape 11 rounded scheduling approximation $A + B - 0.5r_i - \phi$, which gives $2.0\phi$ and $2.75\phi$ respectively.)*

#### Mode 2 — `'bend-deduction-2d'` (Selected Office/Site Detailing Convention — Empirical `2Ø` per `90°` Bend Deduction)

- Clearly labeled in UI, schedules, exports, and provenance as:
  **`"Selected Detailing Convention: 2Ø Bend Deduction per 90° Bend (Empirical Outside-Dimension Correction — Non-Codified)"`**.
- Computes $L_{\text{cut}} = \sum_{j=1}^{m} L_j - \sum_{k=1}^{m-1} 2\phi \cdot \frac{\alpha_k}{\pi/2}$ for bends $\alpha_k \le 90^\circ$, while still enforcing physical mandrel tangent-run feasibility so unbendable bars are rejected.

### 3. Persistent Bar Marks vs. Geometric Shape Keys

- `computeCanonicalBarShapeKey()` identifies **geometric equivalence** of physical bar shapes (invariant to 3D translation, 3D rotation, and start/end reversal, while distinguishing chiral/mirror/Z-vs-U shapes).
- **Persistent Bar Marks (`01`, `02`, ...) belong to the Project Domain (`@axumatic/engineering-domain` & `@axumatic/data-repositories`):** Once a bar shape inside an element or schedule is assigned a persistent `barMark` in `.axp`, adding a new reinforcement shape later allocates `nextAvailableBarMarkNumber` rather than renumbering existing bar marks.

## Consequences

- Standards citations in code, UI, schedules, and ADRs accurately reflect `ISO 3766:2003` Clauses 6.2 & 7.2(e)/7.3(e) and `ES EN 1992-1-1:2015` (`CES 149:2015`) Clause 8.3, Table 8.1N.
- Persistent bar-mark stability across project edits is enforced in Step 2 domain/repository services.
