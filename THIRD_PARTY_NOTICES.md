# Third-Party Open-Source Notices & Clean-Room Attribution

Axumatic incorporates direct `MIT`-licensed npm runtime dependencies (in adapter packages) as well as clean-room TypeScript geometric adaptations of permissively licensed open-source structural detailing components.

---

## 1. Direct Runtime Dependencies (`MIT`)

| Package | Version | License | Upstream Repository / Author | Workspace Scope |
|---|---|---|---|---|
| `better-sqlite3` | `13.2.0` | `MIT` | WiseLibs (`JoshuaWise/better-sqlite3`) | `@axumatic/data-database`, `@axumatic/desktop` |
| `react` / `react-dom` | `19.3.1` | `MIT` | Meta Platforms, Inc. | `@axumatic/desktop` |
| `nasjidwg` | `0.19.0` | `MIT` | NASJI (`NASJI-Packages/nasjidwg`) | `@axumatic/exchange-dxf` |
| `dxf-render` | `1.7.2` | `MIT` | Timur Arbaev (`arbaev/dxf-kit`) | `@axumatic/viewer-2d` |
| `three` | `0.187.0` | `MIT` | Three.js Authors (`mrdoob/three.js`) | `@axumatic/viewer-2d`, `@axumatic/viewer-3d` |
| `exceljs` | `4.4.0` | `MIT` | Guyon Roche & contributors (`exceljs/exceljs`) | `@axumatic/exchange-excel` |
| `pdf-lib` | `1.17.1` | `MIT` | Andrew Dillon (`Hopding/pdf-lib`) | `@axumatic/exchange-pdf` |
| `pdfkit` | `0.21.0` | `MIT` | Devon Govett (`foliojs/pdfkit`) | `@axumatic/exchange-pdf` |

---

## 2. Clean-Room Architectural & Geometric Adaptations

### A. `IPedrax/BIMCraft` (`MIT OR Apache-2.0`)
- **Upstream Source:** `https://github.com/IPedrax/BIMCraft` (`crates/core/src/{rebar.rs,steel.rs,reinforce.rs}`)
- **License:** Dual-licensed under `MIT` or `Apache-2.0`; adopted under the **`MIT` License**.
- **Scope of Clean-Room Adaptation in `@axumatic/engineering-geometry`:**
  - Orthonormal 3D local coordinate frame (`Frame3D { o, a, b, c }`) transformations.
  - Orthogonal footing mesh layer Z-stacking (`clearCover + lowerPhi + upperPhi / 2`).
  - Reversal-invariant canonical bar-shape signature (`barShapeKey`) for deterministic bar-mark deduplication.
  - 3D filleted rebar centerline & radial tube mesh tessellation concepts.

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### B. `Pravin-surawase/structural_engineering_lib` (`MIT`)
- **Upstream Source:** `https://github.com/Pravin-surawase/structural_engineering_lib` (`Python/structural_lib/codes/is456/footing/detailing.py`)
- **License:** `MIT` License.
- **Scope of Clean-Room Adaptation in `@axumatic/engineering-geometry`:**
  - First-to-last bar centerline span (`W - c_start - c_end - phi`) and uniform spacing layouts.
  - Rectangular footing central-band (`2 / (beta + 1)`) and symmetric outer-band bar partitioning without duplicate boundary bars.
  - Exact mandrel centerline radius (`r_i + phi / 2`), horizontal straight tangent run checks, and vertical hook envelope fit checks (`vertical_required <= vertical_available`).
  - *(Note: Upstream `IS 456` strength checks and `IS 2502` `0.5*d` beam bend approximations are intentionally excluded.)*

```text
MIT License

Copyright (c) Pravin Surawase and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
