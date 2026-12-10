# Screen 07 — Installation / Setup Wizard (`07-installation-wizard`)

Production **Standalone OS Setup Wizard UI** (`1480 × 1000` @ 2x / `740 × 500` @ 1x) and lean developer asset pack for **Axumatic**, designed per `/home/user/DESIGN_RULES.md` (Rule 2: fixed-size OS standalone installer window proportions, matching native Windows/NSIS/WiX/InnoSetup desktop installers).

---

## Folder Structure

```text
07-installation-wizard/
├── 07-installation-wizard.png              # 1480×1000 (@2x) standalone OS Setup Wizard window
├── spec.json                               # Exact CSS/XAML/WiX layout tokens, gradients, buttons & typography
├── README.md                               # Developer implementation guide
└── assets/                                 # ONLY true non-code visual assets, vector SVGs & fonts
    ├── installer-sidebar-wireframe.png     # 440×824 RGBA straight-alpha 3D BIM structural tower wireframe
    ├── logo-lockup-stacked-clay.png        # 1600×879 RGBA official uppercase stacked AXUMATIC lockup
    ├── logo-mark-clay.png                  # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                   # 1024×1024 RGBA OS setup executable icon
    ├── icons/
    │   ├── installer-check.svg             # Vector component checklist icon
    │   └── installer-verified-shield.svg   # Vector code-signing verified publisher shield
    └── fonts/                              # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Highlights for Software Development
* **Authentic Standalone OS Installer Proportions**: `740 × 500` logical (`1480 × 1000` @ 2x) non-maximizable setup window (`Minimize` + `Close` only), matching enterprise engineering desktop installers.
* **100% Realistic Parametric 3D Tower Wireframe (`assets/installer-sidebar-wireframe.png`)**: Mathematically projected 5-story structural frame with 2-story stepped podium, double-flange girders, lateral X-bracing, floor joists, and glowing nodes on pure straight-alpha transparency.
* **Zero Bloat**: All window surfaces, dark espresso gradients, blueprint grids, component cards, badges, and wizard buttons (`< Back`, `Next >`, `Cancel`) are defined in `spec.json` for clean native code implementation.
