# Screen 08 — Installation Wizard Step 2: License & Destination (`08-installation-step-2`)

Production **Standalone OS Setup Wizard — Step 2 of 4 (`1480 × 1000` @ 2x / `740 × 500` @ 1x)** and lean developer asset pack for **Axumatic**, directly continuing from **Screen 07 (Welcome Step 1)** with pixel-locked window chrome and left sidebar continuity.

---

## Folder Structure

```text
08-installation-step-2/
├── 08-installation-step-2.png              # 1480×1000 (@2x) Step 2: License Agreement & Install Location
├── spec.json                               # Exact CSS/XAML/WiX layout tokens, inputs, checkboxes & buttons
├── README.md                               # Developer implementation guide
└── assets/                                 # ONLY true non-code visual assets, vector SVGs & fonts
    ├── installer-sidebar-wireframe.png     # 440×824 RGBA straight-alpha 3D BIM structural tower wireframe
    ├── logo-lockup-stacked-clay.png        # 1600×879 RGBA official uppercase stacked AXUMATIC lockup
    ├── logo-mark-clay.png                  # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                   # 1024×1024 RGBA OS setup executable icon
    ├── icons/
    │   ├── control-check.svg               # Vector checkbox checkmark
    │   ├── folder-browse.svg               # Vector destination folder icon
    │   ├── storage-drive.svg               # Vector workstation NVMe drive icon
    │   └── installer-verified-shield.svg   # Vector code-signing verified publisher shield
    └── fonts/                              # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Highlights for Software Development
* **Pixel-Locked Frame Continuity with Step 1**: Clicking `Next >` on Step 1 transitions seamlessly inside the exact `1480 × 1000` (@2x) standalone OS setup window without layout shifts; `< Back` transitions from disabled to active.
* **Enterprise Engineering Step 2 Controls**:
  * 4-step segmented progress indicator (`Step 1` green completed `#6AD28B`, `Step 2` active Brand Clay `#DF895E`, `Steps 3–4` upcoming).
  * Scrollable **End-User License Agreement (EULA)** viewport with `I accept the terms in the License Agreement` checkbox.
  * **Destination Folder** selector (`C:\Program Files\AXUMATIC\AXUMATIC 1.0` + `Browse...`), `.axp` file association / Solver CLI `PATH` option, and live **NVMe Disk Space** meter (`1.84 GB required` / `412.6 GB available — Sufficient Space`).
