# Screen 09 — Installation Wizard Step 3: Components & Shortcuts (`09-installation-step-3`)

Production **Standalone OS Setup Wizard — Step 3 of 4 (`1480 × 1000` @ 2x / `740 × 500` @ 1x)** and lean developer asset pack for **Axumatic**, directly continuing from **Screen 08 (Step 2: License & Destination)** with pixel-locked window chrome and left sidebar continuity.

---

## Folder Structure

```text
09-installation-step-3/
├── 09-installation-step-3.png              # 1480×1000 (@2x) Step 3: Select Components & Shortcuts
├── spec.json                               # Exact CSS/XAML/WiX layout tokens, modules list & buttons
├── README.md                               # Developer implementation guide
└── assets/                                 # ONLY true non-code visual assets, vector SVGs & fonts
    ├── installer-sidebar-wireframe.png     # 440×824 RGBA straight-alpha 3D BIM structural tower wireframe
    ├── logo-lockup-stacked-clay.png        # 1600×879 RGBA official uppercase stacked AXUMATIC lockup
    ├── logo-mark-clay.png                  # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                   # 1024×1024 RGBA OS setup executable icon
    ├── icons/
    │   ├── control-check.svg               # Vector checkbox checkmark
    │   ├── control-chevron-down.svg        # Vector dropdown chevron
    │   ├── component-required-lock.svg     # Vector lock icon for mandatory core module
    │   └── installer-verified-shield.svg   # Vector code-signing verified publisher shield
    └── fonts/                              # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Highlights for Software Development
* **Consistent Package Math Across All Wizard Steps**: The 4 checked modules (`980 MB + 420 MB + 280 MB + 160 MB`) sum to exactly **`1.84 GB`**, matching Step 1 (`Estimated disk space required: 1.84 GB`) and Step 2 (`Space required: 1.84 GB` out of `412.6 GB` → `Free after install: 410.8 GB`).
* **Ready-to-Install Action**: The primary CTA button transitions from `Next >` to **`Install`**, launching Step 4 (`Installing AXUMATIC` progress & completion).
