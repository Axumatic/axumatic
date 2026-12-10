# Screen 01 — Launching / Splash Screen (`01-launching-screen`)

Production UI/UX screen and clean non-code asset bundle for **Axumatic**, following `/home/user/DESIGN_RULES.md`.

---

## Folder Structure

```text
01-launching-screen/
├── 01-launching-screen.png                  # Final 1600×1360 (2x HiDPI) production UI design
├── spec.json                                # Exact CSS/XAML code tokens, coordinates, colors & typography
├── README.md                                # Developer implementation guide
└── assets/                                  # ONLY non-code visual assets + fonts
    ├── structure-wireframe.png              # 1600×1360 RGBA transparent 3D BIM structural frame
    ├── logo-lockup-horizontal-clay.png      # 2400×434 RGBA official uppercase AXUMATIC lockup
    ├── logo-mark-clay.png                   # 2048×1788 RGBA standalone Clay (#DF895E) truss mark
    ├── app-icon-1024.png                    # 1024×1024 RGBA OS application icon
    └── fonts/                               # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Code vs. Asset Responsibility

* **Built natively in code** (zero image bloat; exact values in `spec.json`):
  * Dark Espresso Ink window background gradient (`#160F0C` → `#231711` → `#0C0806`) + subtle radial clay glow
  * `40px` (`80px` @ 2x) engineering grid lines (`rgba(223, 137, 94, 0.035)`)
  * Frameless rounded desktop window border (`10px` radius @ 1x, `1.5px solid rgba(255, 224, 204, 0.24)`)
  * Pill progress bar track (`rgba(62, 46, 38, 0.92)`) & animated Brand Clay gradient fill (`#D2764A` → `#DF895E` → `#EE9666`)
  * Dynamic status label (`Initializing Axumatic...`) and percentage (`88%`) using `Inter`
* **Loaded from `assets/`**:
  * `structure-wireframe.png` — True 3D perspective structural engineering frame (straight columns, spandrel girders, floor joists, lateral X-bracing, and cantilevered upper box) on pure straight-alpha transparency
  * `logo-lockup-horizontal-clay.png` — Official uppercase `AXUMATIC | STRUCTURAL ENGINEERING AUTOMATION` lockup
  * `app-icon-1024.png` & `fonts/*.ttf`
