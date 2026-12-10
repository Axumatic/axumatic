# Screen 06 — About AXUMATIC Dialog (`06-about-dialog`)

Production **16:9 Full-Screen Modal UI** (`2560 × 1440` QHD / `1920 × 1080` FHD scale) and clean non-code developer asset pack for **Axumatic**, cloning **Reference Board 1 (About & Help)** centered over our full-screen 3D Main Workspace per `/home/user/DESIGN_RULES.md`.

---

## Folder Structure

```text
06-about-dialog/
├── 06-about-dialog.png                     # 2560×1440 (16:9) full-screen workspace with centered About modal
├── spec.json                               # Exact CSS/XAML modal tokens, gradients, buttons & typography
├── README.md                               # Developer implementation guide
└── assets/                                 # ONLY true non-code visual assets & fonts
    ├── about-structure-wireframe.png       # 1320×552 RGBA transparent 3D BIM stepped building wireframe
    ├── logo-lockup-horizontal-clay.png     # 2400×434 RGBA official uppercase AXUMATIC lockup
    ├── logo-mark-clay.png                  # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                   # 1024×1024 RGBA OS application icon
    └── fonts/                              # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Highlights for Software Development
* **Parametric 3D BIM Wireframe (`assets/about-structure-wireframe.png`)**: Mathematically projected 3-story stepped commercial building wireframe with crisp orthogonal columns, spandrel girders, floor joists, roof parapet rails, and glowing beam-column connection nodes on pure straight-alpha transparency—zero AI warping.
* **Zero Bloat**: All background gradients, subtle grid lines, metadata text, links, and footer buttons (`System Info...`, `Check for Updates`, `OK`) are implemented natively in code via `spec.json`.
