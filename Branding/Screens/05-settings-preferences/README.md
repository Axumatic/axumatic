# Screen 05 — Settings & Preferences (`05-settings-preferences`)

Production **16:9 Full-Screen Modal UI** (`2560 × 1440` QHD / `1920 × 1080` FHD scale) and clean non-code asset pack for **Axumatic**, cloning **Reference Board 1 (Settings & Preferences)** centered over our full-screen 3D Main Workspace per `/home/user/DESIGN_RULES.md`.

---

## Folder Structure

```text
05-settings-preferences/
├── 05-settings-preferences.png          # 2560×1440 (16:9) full-screen workspace with centered Settings modal
├── spec.json                            # Exact CSS/XAML modal tokens, checkboxes, dropdowns & layout metrics
├── README.md                            # Developer implementation guide
└── assets/                              # ONLY true non-code visual assets, vector SVGs & fonts
    ├── logo-mark-clay.png               # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                # 1024×1024 RGBA OS application icon
    ├── icons/                           # 9 clean vector SVG icons (all 7 settings categories + form controls)
    └── fonts/                           # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Code vs. Asset Responsibility
* **100% Code-Native UI**: Because Settings & Preferences is a pure configuration dialog with zero raster photography, **zero unnecessary PNGs** were generated. Every container, sidebar pill, checkbox, dropdown combo box, and button (`Restore Defaults`, `OK`, `Cancel`) is implemented directly in code via `spec.json`.
* **Clean Vector SVGs (`assets/icons/`)**: Includes crisp vector icons for all 7 navigation categories (`General`, `Appearance`, `Units & Standards`, `Directories`, `Backup & Recovery`, `Performance`, `About`) plus `control-check.svg` and `control-chevron-down.svg`.
