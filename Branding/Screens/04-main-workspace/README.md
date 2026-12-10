# Screen 04 — Main Structural Engineering Workspace (`04-main-workspace`)

True **16:9 Full-Screen Maximized BIM / CAE Desktop Workspace** (`2560 × 1440` QHD / `1920 × 1080` FHD scale) and clean non-code asset bundle for **Axumatic**, cloning **Reference Board 1 (Main Workspace)** and rebranding to our mandatory **Dark Espresso Ink + Brand Clay (`#DF895E`) + Uppercase `AXUMATIC`** rules (`/home/user/DESIGN_RULES.md`).

---

## Folder Structure

```text
04-main-workspace/
├── 04-main-workspace.png               # 2560×1440 (16:9) full-screen 3D BIM structural workspace
├── spec.json                           # Exact 3-pane docking layout, ribbon, inspector & viewport tokens
├── README.md                           # Developer implementation guide
└── assets/                             # ONLY true non-code visual assets, vector SVGs & fonts
    ├── bim-rc-structure-3d.png         # 1650×1084 RGBA transparent 3D RC structure & rebar model
    ├── logo-mark-clay.png              # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png               # 1024×1024 RGBA OS application icon
    ├── icons/                          # 20 clean vector SVG icons (ribbon tools + structural tree nodes)
    └── fonts/                          # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Engineering & UX Highlights
* **100% Mathematically Accurate 3D Structural BIM Viewport**:
  * Every concrete footing (`2.50 × 2.50 × 0.80 m`), column, drop beam, two-way floor slab, and exposed steel rebar starter cage (`8` longitudinal bars + `3` tie stirrups per column) is projected with true perspective vanishing points and zero AI warping.
  * Selected **Footing `F1`** at Grid `B-1` (`-6.000, 0.000`) is highlighted in Brand Clay (`#DF895E`) in both the **Project Explorer**, the **3D Viewport**, and the **Properties Inspector**—including a live **ACI 318-19 Design Check (`PASS 0.74`)** utilization bar!
* **Clean Non-Code Asset Separation**:
  * All dockable panes, ribbon groups, tree items, property inputs, viewport tabs, status bar coordinate readouts, and layout split toggles are built natively in code via `spec.json`, while `assets/` provides the 20 vector SVGs, fonts, logos, and the standalone transparent 3D BIM structure render (`bim-rc-structure-3d.png`).
