import { createContext, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  fitView,
  isEditableTarget,
  panBy,
  spaceHandShortcutActive,
  viewBoxFrom,
  wheelZoomFactor,
  zoomAt,
  zoomCentered,
  type RectLike,
  type ViewBox,
  type ViewCenterScale,
} from './viewport-2d-math';

/**
 * The active workspace tool (top-bar tools strip). 'pan' is the first tool;
 * future tools slot into the same state. One global tool applies to every 2D
 * surface, like a professional CAD toolbar.
 */
export type ViewportTool = 'select' | 'pan';

export type ViewportToolState = {
  tool: ViewportTool;
  setTool: (tool: ViewportTool) => void;
};

export const ViewportToolContext = createContext<ViewportToolState | null>(null);

export type Viewport2DNav = {
  zoomPct: number;
  /** True when the pan tool is in use (top-bar tool or Ctrl+H). */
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
 *   • pan tool from the top bar (or Ctrl+H) — drag to pan
 *   • hold Space (temporary hand) + drag — works while hovering the surface,
 *     even if a form field still has focus
 *   • middle-mouse drag = pan, always; touch drag = pan
 *   • wheel / trackpad scroll = zoom anchored at the cursor
 *   • keys: + / = zoom in, − / _ zoom out, 0 or Home = fit, Esc = back to select
 *   • middle-button double-click = fit to view
 * Tracked as centre + scale (no delta accumulation) so it cannot drift.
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

  // Tool state: the global top-bar tool when a provider exists, otherwise
  // local per-surface state (the hook stays usable standalone).
  const toolState = useContext(ViewportToolContext);
  const [localHand, setLocalHand] = useState(false);
  const handActive = toolState ? toolState.tool === 'pan' : localHand;
  const setHandActive = useMemo(
    () => (active: boolean) => {
      if (toolState) toolState.setTool(active ? 'pan' : 'select');
      else setLocalHand(active);
    },
    [toolState],
  );
  const handActiveRef = useRef(handActive);
  handActiveRef.current = handActive;
  const setHandActiveRef = useRef(setHandActive);
  setHandActiveRef.current = setHandActive;

  const [view, setView] = useState<ViewCenterScale>(() => fitView(base));
  const viewRef = useRef(view);
  const [panning, setPanning] = useState(false);
  const tempHandRef = useRef(false);
  const panLastRef = useRef<{ x: number; y: number } | null>(null);

  const apply = (next: ViewCenterScale) => {
    viewRef.current = next;
    setView(next);
  };

  // Reset to fit whenever the drawing geometry changes.
  useEffect(() => {
    apply(fitView(base));
  }, [base]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const rectNow = (): RectLike | null => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };
    // Hover/focus are evaluated on demand — event-driven enter/leave state can
    // go stale (pointer already inside at bind time, focus moves silently).
    const surfaceState = () => ({
      hovered: el.matches(':hover'),
      focused: el.contains(document.activeElement),
      typingInField: isEditableTarget(document.activeElement),
    });

    // Native wheel listener: React's onWheel is passive and cannot preventDefault.
    const onWheel = (event: WheelEvent) => {
      const rect = rectNow();
      if (!rect) return;
      event.preventDefault();
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      apply(zoomAt(base, viewRef.current, factor, rect, event.clientX, event.clientY));
    };
    el.addEventListener('wheel', onWheel, { passive: false });

    const panMode = (event: PointerEvent) =>
      event.button === 1 || event.pointerType === 'touch' || handActiveRef.current || tempHandRef.current;

    const onPointerDown = (event: PointerEvent) => {
      if (!panMode(event)) return;
      event.preventDefault();
      // preventDefault suppresses the default focus behaviour — focus the
      // surface explicitly so keyboard shortcuts follow the interaction.
      el.focus({ preventScroll: true });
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
    // Middle click can autoscroll in some environments — suppress on the surface.
    const onAuxClick = (event: MouseEvent) => event.preventDefault();
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    el.addEventListener('dblclick', onDoubleClick);
    el.addEventListener('auxclick', onAuxClick);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key;
      if (key === ' ') {
        if (!spaceHandShortcutActive(surfaceState())) return;
        event.preventDefault();
        tempHandRef.current = true;
        return;
      }
      if (isEditableTarget(event.target)) return;
      const s = surfaceState();
      if (!s.hovered && !s.focused) return;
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
        setHandActiveRef.current(false);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') tempHandRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('dblclick', onDoubleClick);
      el.removeEventListener('auxclick', onAuxClick);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [base, containerRef]);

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

/**
 * Floating zoom cluster for a 2D surface (the pan tool lives in the top-bar
 * tools strip; this cluster is view navigation only).
 */
export function Viewport2DControls({ nav }: { nav: Viewport2DNav }) {
  return (
    <div className="viewport-nav" role="toolbar" aria-label="View controls">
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
          <path {...ICON_STROKE} d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
        </svg>
      </button>
    </div>
  );
}
