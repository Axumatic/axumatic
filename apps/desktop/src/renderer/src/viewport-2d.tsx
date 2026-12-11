import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  fitView,
  isEditableTarget,
  panBy,
  viewBoxFrom,
  wheelZoomFactor,
  zoomAt,
  zoomCentered,
  type RectLike,
  type ViewBox,
  type ViewCenterScale,
} from './viewport-2d-math';

export type Viewport2DNav = {
  zoomPct: number;
  handActive: boolean;
  setHandActive: (active: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  cursor: 'default' | 'grab' | 'grabbing';
};

export type UseViewport2DOptions = {
  containerRef: RefObject<HTMLElement | null>;
  /** The fit ("100%") window, in SVG user units. */
  baseViewBox: ViewBox;
};

/**
 * Precision 2D viewport navigation for one surface:
 *   • hand tool (toggle) + hold Space (temporary) + middle-mouse drag = pan
 *   • wheel / trackpad scroll = zoom anchored at the cursor
 *   • keys: + / = zoom in, − / _ zoom out, 0 or Home = fit, Esc = exit hand
 *   • one-finger touch drag = pan
 * Tracked as centre + scale (no delta accumulation) so it cannot drift.
 * Reusable by any 2D view — sheets, and other sections later.
 */
export function useViewport2D(options: UseViewport2DOptions): { viewBoxAttr: string; nav: Viewport2DNav } {
  const { containerRef, baseViewBox } = options;
  const baseKey = `${baseViewBox.x},${baseViewBox.y},${baseViewBox.width},${baseViewBox.height}`;
  const base = useMemo(
    () => baseViewBox,
    // Re-derive only when the geometry actually changes (not per render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseKey],
  );

  const [view, setView] = useState<ViewCenterScale>(() => fitView(base));
  const viewRef = useRef(view);
  const [handActive, setHandActive] = useState(false);
  const [panning, setPanning] = useState(false);
  const tempHandRef = useRef(false);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const panLastRef = useRef<{ x: number; y: number } | null>(null);

  const apply = (next: ViewCenterScale) => {
    viewRef.current = next;
    setView(next);
  };

  // Reset to fit whenever the drawing geometry changes.
  useEffect(() => {
    apply(fitView(base));
  }, [base]);

  // Keyboard zoom is active while the pointer is over the surface or it has focus.
  const shortcutsActive = () => hoveredRef.current || focusedRef.current;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const rectNow = (): RectLike | null => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };

    // Native wheel listener: React's onWheel is passive and cannot preventDefault.
    const onWheel = (event: WheelEvent) => {
      const rect = rectNow();
      if (!rect) return;
      event.preventDefault();
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      apply(zoomAt(base, viewRef.current, factor, rect, event.clientX, event.clientY));
    };
    el.addEventListener('wheel', onWheel, { passive: false });

    const onPointerEnter = () => {
      hoveredRef.current = true;
    };
    const onPointerLeave = () => {
      hoveredRef.current = false;
    };
    const onFocus = () => {
      focusedRef.current = true;
    };
    const onBlur = () => {
      focusedRef.current = false;
    };
    el.addEventListener('pointerenter', onPointerEnter);
    el.addEventListener('pointerleave', onPointerLeave);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);

    const panMode = (event: PointerEvent) =>
      event.button === 1 || event.pointerType === 'touch' || handActive || tempHandRef.current;

    const onPointerDown = (event: PointerEvent) => {
      if (!panMode(event)) return;
      event.preventDefault();
      el.setPointerCapture(event.pointerId);
      panLastRef.current = { x: event.clientX, y: event.clientY };
      setPanning(true);
    };
    const onPointerMove = (event: PointerEvent) => {
      const last = panLastRef.current;
      if (!last) return;
      const rect = rectNow();
      if (!rect) return;
      const dx = event.clientX - last.x;
      const dy = event.clientY - last.y;
      panLastRef.current = { x: event.clientX, y: event.clientY };
      apply(panBy(base, viewRef.current, dx, dy, rect));
    };
    const onPointerUp = (event: PointerEvent) => {
      if (panLastRef.current && el.hasPointerCapture(event.pointerId)) {
        el.releasePointerCapture(event.pointerId);
      }
      panLastRef.current = null;
      setPanning(false);
    };
    // Middle-button double-click = fit to view (CAD zoom-extents convention).
    const onDoubleClick = (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      apply(fitView(base));
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    el.addEventListener('dblclick', onDoubleClick);
    // Middle click can autoscroll in some environments — suppress on the surface.
    el.addEventListener('auxclick', (event) => event.preventDefault());

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      const key = event.key;
      if (key === ' ') {
        if (!shortcutsActive()) return;
        event.preventDefault();
        tempHandRef.current = true;
        return;
      }
      if (!shortcutsActive()) return;
      const rect = rectNow();
      if (key === '+' || key === '=') {
        event.preventDefault();
        if (rect) apply(zoomCentered(base, viewRef.current, 1.25, rect));
      } else if (key === '-' || key === '_') {
        event.preventDefault();
        if (rect) apply(zoomCentered(base, viewRef.current, 1 / 1.25, rect));
      } else if (key === '0' || key === 'Home') {
        event.preventDefault();
        apply(fitView(base));
      } else if (key === 'Escape') {
        tempHandRef.current = false;
        setHandActive(false);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') tempHandRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerenter', onPointerEnter);
      el.removeEventListener('pointerleave', onPointerLeave);
      el.removeEventListener('focus', onFocus);
      el.removeEventListener('blur', onBlur);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('dblclick', onDoubleClick);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [base, handActive, containerRef]);

  const vb = viewBoxFrom(base, view);
  const viewBoxAttr = `${vb.x} ${vb.y} ${vb.width} ${vb.height}`;
  const cursor: Viewport2DNav['cursor'] = panning ? 'grabbing' : handActive || tempHandRef.current ? 'grab' : 'default';

  const nav: Viewport2DNav = {
    zoomPct: Math.round(view.scale * 100),
    handActive,
    setHandActive,
    zoomIn: () => {
      const rect = elRect(containerRef);
      if (rect) apply(zoomCentered(base, viewRef.current, 1.25, rect));
    },
    zoomOut: () => {
      const rect = elRect(containerRef);
      if (rect) apply(zoomCentered(base, viewRef.current, 1 / 1.25, rect));
    },
    fit: () => apply(fitView(base)),
    cursor,
  };

  return { viewBoxAttr, nav };
}

function elRect(containerRef: RefObject<HTMLElement | null>): RectLike | null {
  const el = containerRef.current;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

const ICON_STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

/** Compact floating navigation cluster for a 2D surface. */
export function Viewport2DControls({ nav }: { nav: Viewport2DNav }) {
  return (
    <div className="viewport-nav" role="toolbar" aria-label="View navigation">
      <button
        type="button"
        className={nav.handActive ? 'is-active' : undefined}
        aria-pressed={nav.handActive}
        title="Pan — drag, or hold Space, or drag with the middle mouse button"
        onClick={() => nav.setHandActive(!nav.handActive)}
      >
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
          {/* Hand (pan) */}
          <path
            {...ICON_STROKE}
            d="M5.2 8.3V3.9a1 1 0 0 1 2 0v3.2m0-.6V2.9a1 1 0 0 1 2 0v3.9m0-.4V3.7a1 1 0 0 1 2 0v4.4c0 2.9-1.7 5-4.4 5-1.9 0-3-.8-4-2.2L2 9.4a1 1 0 0 1 1.6-1.2l1.6 1.6"
          />
        </svg>
      </button>
      <span className="viewport-nav-sep" aria-hidden="true" />
      <button type="button" title="Zoom out (−)" onClick={nav.zoomOut}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
          <path {...ICON_STROKE} d="M3.5 8h9" />
        </svg>
      </button>
      <span className="viewport-nav-pct" title="Zoom — click to fit view">
        {nav.zoomPct}%
      </span>
      <button type="button" title="Zoom in (+)" onClick={nav.zoomIn}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
          <path {...ICON_STROKE} d="M8 3.5v9M3.5 8h9" />
        </svg>
      </button>
      <span className="viewport-nav-sep" aria-hidden="true" />
      <button type="button" title="Fit to view (0)" onClick={nav.fit}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
          {/* Fit (corner brackets) */}
          <path {...ICON_STROKE} d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
        </svg>
      </button>
    </div>
  );
}
