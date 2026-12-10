# Screen 10 — Installation Wizard Step 4: Installing AXUMATIC (`10-installation-step-4`)

Production **Standalone OS Setup Wizard — Step 4 of 4 (`1480 × 1000` @ 2x / `740 × 500` @ 1x)** and lean developer asset pack for **Axumatic**, directly continuing from **Screen 09 (Step 3: Components & Shortcuts)** when the user clicks `Install`.

---

## Folder Structure

```text
10-installation-step-4/
├── 10-installation-step-4.png              # 1480×1000 (@2x) Step 4: Live Deployment Progress & Log
├── spec.json                               # Exact CSS/XAML/WiX layout tokens, progress bar & log styles
├── README.md                               # Developer implementation guide
└── assets/                                 # ONLY true non-code visual assets, vector SVGs & fonts
    ├── installer-sidebar-wireframe.png     # 440×824 RGBA straight-alpha 3D BIM structural tower wireframe
    ├── logo-lockup-stacked-clay.png        # 1600×879 RGBA official uppercase stacked AXUMATIC lockup
    ├── logo-mark-clay.png                  # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                   # 1024×1024 RGBA OS setup executable icon
    ├── icons/
    │   ├── log-step-done.svg               # Vector completed task badge icon
    │   ├── log-step-active.svg             # Vector active deployment spinner icon
    │   ├── deployment-log.svg              # Vector activity log terminal icon
    │   └── installer-verified-shield.svg   # Vector code-signing verified publisher shield
    └── fonts/                              # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Highlights for Software Development
* **Consistent End-to-End Telemetry**: Tracks `1.40 GB / 1.84 GB` (`76%`) across the exact modules selected in Step 3 (`Core 3D BIM Modeler & FEA Solver`, `International Design Code Libraries`, `Automated Detailing & Rebar BBS`, and `IFC 4×3 / DXF / DWG Interoperability`).
* **Native OS Setup Button Behavior**: During active file extraction and DLL registration, `< Back`, `Next >`, and the window `Close` button are safely disabled while `Cancel` remains available for clean rollback.
