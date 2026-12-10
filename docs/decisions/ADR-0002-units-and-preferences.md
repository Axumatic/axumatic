# ADR-0002: Canonical Dimensional System, Coordinate Convention, Computational vs. Fabrication Tolerances, and Ethiopian Unit & Drafting Preferences (`OD-001`)

- **Status:** Accepted (Updated in Step 1.1 Readiness Hardening)
- **Date:** 2026-12-09
- **Resolves:** `OD-001` (Canonical units and coordinate convention)
- **Sources:**
  - `What Is Axumatic/Axumatic_V1_Product_and_Engineering_Specification.pdf` (Sections 4–10, 17–18, 24)
  - `What Is Axumatic/Axumatic_Technical_Architecture_Specification_Rev_1.2.pdf`
  - `CES 149:2015` (*Design of Concrete Structures — Part 1-1: General rules and rules for buildings*, identical to `ES EN 1992-1-1:2015`)
  - `CES 101` (*Steel for the reinforcement of concrete — Part 2: Ribbed bars*, aligned with `ISO 6935-2`)
  - `ES ISO 3766:2003` (*Construction drawings — Simplified representation of concrete reinforcement*)

## Context

Ethiopian structural engineering offices operate with mixed metric display and drafting conventions across structural plans, foundation details, reinforcement schedules, bar bending schedules (BBS), and material takeoffs:

- **Grid spans, site/level elevations, and 12.0 m stock bar lengths:** typically expressed in meters (`m`, e.g., `±0.00`, `-1.80`).
- **General arrangement / plan dimensions:** expressed in either millimeters (`mm`) or centimeters (`cm`) depending on office standard.
- **Concrete member sizes, nominal cover ($c_{\text{nom}}$), and rebar nominal diameters:** universally expressed in millimeters (`mm`), including Ethiopian ECAE-certified market diameters `Ø8, Ø10, Ø12, Ø14, Ø16, Ø20, Ø24, Ø25, Ø28, Ø32, Ø40` (notably `Ø14` and `Ø24`).
- **Reinforcement callouts:** varied office notations such as `Ø16 @ 150 c/c`, `12Ø16 c/c 150`, or bar-mark-prefixed `H16-01-150`.
- **Mass & procurement summaries:** computed in kilograms (`kg`), frequently reported alongside `Quintal` (`100 kg`) and metric `Ton` (`1000 kg`).
- **AutoCAD / DXF target drawing units (`$INSUNITS`):** varies by office template (`mm`, `cm`, or `m`).

Storing user-selected display units as untyped floats inside persisted geometry or input records risks unit confusion or floating-point drift when preferences change. Furthermore, computational floating-point tolerances must never be conflated with physical construction/fabrication tolerances ($\Delta c_{\text{dev}}$, cutting tolerances, or bending deductions).

## Decision

### 1. Dimensionally Typed Canonical Internal Unit System

All persisted engineering inputs, derived geometry, structural loads/envelopes, and physical quantities in `.axp` SQLite databases and in-memory domain objects use an immutable, coherent SI-millimeter-newton-megapascal (`mm–N–MPa–kg–rad`) canonical base, represented in TypeScript via branded nominal scalar types (`Quantity<Dimension>`):

| Physical Dimension | Canonical Unit | Branded Type | Coherent Identity & Display Conversions |
|---|---|---|---|
| **Length / Coordinate / Diameter / Cover** | `mm` | `LengthMm` | `1 cm = 10 mm`, `1 m = 1000 mm` |
| **Area** | `mm²` | `AreaMm2` | `1 cm² = 100 mm²`, `1 m² = 1e6 mm²` |
| **Volume** | `mm³` | `VolumeMm3` | `1 m³ = 1e9 mm³` |
| **Plane Angle** | `rad` | `AngleRad` | `180 deg = π rad` |
| **Mass** | `kg` | `MassKg` | `1 quintal = 100 kg`, `1 ton = 1000 kg` |
| **Force** | `N` | `ForceN` | `1 kN = 1000 N`, `1 MN = 1e6 N` |
| **Bending / Torsional Moment** | `N·mm` | `MomentNmm` | `1 kN·m = 1e6 N·mm`, `1 N·m = 1000 N·mm` |
| **Stress / Strength / Bearing Pressure** | `MPa` (`N/mm²`) | `StressMPa` | `1 kPa = 1e-3 MPa`, `1 GPa = 1000 MPa` |
| **Line Distributed Load** | `N/mm` | `LineLoadNPerMm` | `1 kN/m = 1 N/mm` |
| **Mass Density** | `kg/mm³` | `DensityKgPerMm3` | `7850 kg/m³ = 7.85e-6 kg/mm³` |
| **Unit Weight (Specific Weight)** | `N/mm³` | `UnitWeightNPerMm3` | `25 kN/m³ = 2.5e-5 N/mm³` |

Mid-project changes to display or drafting preferences **never mutate canonical stored numbers** and **never invalidate canonical geometric/engineering computations** whose canonical inputs have not changed; they invalidate only affected drawing/schedule/export deliverables (`Stale`).

### 2. Separation of Rebar Physical Availability, Steel Grades, Design Rules, and Bending Constraints

`@axumatic/engineering-units` separates reinforcement metadata into four distinct concerns rather than assuming every market bar size is universally permitted:

1. **Physical Geometry & Mass Catalog (`RebarPhysicalSpec`):** Nominal diameter $\phi$ (`mm`), cross-sectional area $A_s = \pi \phi^2 / 4$ (`mm²`), and nominal linear mass (`kg/m` and `kg/mm`), flagged with Ethiopian market availability (`Ø8, Ø10, Ø12, Ø14, Ø16, Ø20, Ø24, Ø25, Ø28, Ø32, Ø40`).
2. **Reinforcing Steel Material Grades (`ReinforcingSteelGradeSpec`):** Explicit yield strength $f_{yk}$ (`MPa`), ductility class (`A | B | C`), weldability, and standard reference (e.g., `CES 101` / `ISO 6935-2` grades `B400BWR`, `B500BWR`, plus `ES EN 1992-1-1:2015` Clause 3.2.2(3)P valid design yield range `400–600 MPa` — noting `B300` plain/low-yield bars fall outside EC2's `400–600 MPa` ribbed design scope).
3. **Code-Governed Detailing & Applicability Rules (`RulePack` in `@axumatic/engineering-domain`):** Minimum/maximum bar diameters per member type (e.g., longitudinal vs. link bars, large-diameter rules $\phi > \phi_{\text{large}} = 32\text{ mm}$ per `ES EN 1992-1-1:2015` Clause 8.8) live in versioned `RulePack` definitions, never hardcoded into the unit catalog.
4. **Fabrication & Mandrel Bending Constraints:** Minimum mandrel diameters depend on bar diameter, weld presence, and concrete bearing inside the bend (`ES EN 1992-1-1:2015` Clause 8.3(2) Table 8.1N vs. Clause 8.3(3)); see `ADR-0005`.

### 3. Explicit Separation of Computational Tolerances vs. Physical Fabrication/Construction Tolerances

Axumatic strictly separates IEEE-754 floating-point computational tolerances from physical engineering/shop tolerances:

#### A. Computational Tolerances (Floating-Point Arithmetic Only — Immutable Constants)
- `COMPUTATIONAL_LINEAR_EPSILON_MM = 1e-6` (`0.000001 mm`): Point equality, colinearity, and zero-length vector guards.
- `COMPUTATIONAL_FIT_TOLERANCE_MM = 1e-4` (`0.0001 mm`): Numerical guard on inequality comparisons (`required <= available + 1e-4`) so exact binary float boundaries do not falsely fail.
- `COMPUTATIONAL_ANGULAR_EPSILON_RAD = 1e-9` (`rad`): Axis orthogonality, parallelism, and bend-angle equality.
- `SHAPE_KEY_LENGTH_QUANTIZATION_MM = 0.1` (`0.1 mm`) & `SHAPE_KEY_ANGLE_QUANTIZATION_DEG = 0.1` (`0.1°`): Canonical shape-signature quantization.

#### B. Physical Fabrication & Construction Tolerances (RulePack / Project Parameters — Never Hidden Constants)
- **Concrete Cover Deviation ($\Delta c_{\text{dev}}$):** Governed by `ES EN 1992-1-1:2015` Clause 4.4.1.3 (`c_nom = c_min + Δc_dev`, recommended `Δc_dev = 10 mm` unless quality control permits reduction); engineer supplies approved nominal cover `c_nom` explicitly.
- **BBS Scheduled Cut-Length Rounding Step:** Explicit user/office setting (`bbsCutLengthRoundingStepMm`, e.g., `5 mm` or `10 mm`, never applied to internal 3D geometry).
- **Bar Cutting & Bending Shop Tolerances:** Governed by scheduling/execution standards (e.g., `ISO 3766:2003` Clause 5 / `EN 13670`), recorded as explicit schedule notes or `RulePack` parameters rather than silently altering 3D model coordinates.

### 4. Coordinate System & Preference Precedence Scopes

- **Coordinate Handedness:** Right-handed 3D Cartesian coordinate system (`+X` East / plan right, `+Y` North / plan up, `+Z` Upward elevation; `a × b = +c`).
- **Strict Two-Scope Preference Precedence:**
  1. **Workstation Default Preferences** (stored locally per workstation user profile): Seeds the initial selection in the *Create Project* wizard when starting a new project. Editing Workstation Defaults **never** modifies any existing `.axp` project.
  2. **Project Preferences** (persisted transactionally inside each `.axp` SQLite database): Completely isolated per project file. Opening Project B after Project A loads Project B's stored preferences with zero cross-project state leakage.

## Consequences

- `@axumatic/engineering-units` enforces compile-time dimensional safety, separates physical bar geometry from steel grades and code rules, distinguishes computational vs. fabrication tolerances, and separates structural/geometric input fingerprints from deliverable presentation fingerprints.
