# Screen 03 — Project Creation (`03-project-creation`)

Production **16:9 Full-Screen Modal UI** (`2560 × 1440` QHD / `1920 × 1080` FHD scale) and clean non-code developer asset pack for **Axumatic**, cloning **Reference Board 1 (Project Creation)** over our full-screen desktop application backdrop per `/home/user/DESIGN_RULES.md`.

---

## Folder Structure

```text
03-project-creation/
├── 03-project-creation.png               # 2560×1440 (16:9) full-screen desktop with centered New Project modal
├── spec.json                             # Complete CSS/XAML modal tokens, input states, buttons & layout
├── README.md                             # Developer implementation guide
└── assets/                               # ONLY true non-code visual assets, SVGs & fonts
    ├── logo-mark-clay.png                # 2048×1788 RGBA official Clay (#DF895E) truss mark
    ├── app-icon-1024.png                 # 1024×1024 RGBA OS application icon
    ├── previews/                         # All 4 interactive category preview banners (1000×440 each)
    │   ├── category-building.png         # Modern 4-story commercial office building render
    │   ├── category-foundation.png       # Reinforced concrete footings, grade beams & rebar cages
    │   ├── category-structure.png        # Multi-story structural steel frame, X-bracing & core
    │   └── category-custom.png           # Parametric 3D structural X-Y-Z coordinate & bay grid
    ├── icons/                            # 7 clean vector SVG icons (categories + form controls)
    └── fonts/                            # Inter-Regular, Inter-Medium, Inter-SemiBold, Inter-Bold (.ttf)
```

---

## Highlights for Software Development
* **All 4 Interactive Category Previews Included**: Even though `Building` is selected in the hero screenshot, we generated and exported **all 4 photorealistic 3D engineering renders** (`Building`, `Foundation`, `Structure`, `Custom`) inside `assets/previews/` so when the user clicks between categories in your actual desktop application, the banner updates dynamically!
* **Zero UI Bloat**: Every dialog container, sidebar pill, text input, focus ring, dropdown combo box, checkbox, and footer button (`Create` / `Cancel`) is built natively in code using the exact tokens in `spec.json`.
