/**
 * Precision 2D viewport navigation maths (pan / cursor-anchored zoom / fit).
 *
 * The view is tracked as a centre point + zoom scale relative to a base
 * (fit) viewBox — never as accumulated deltas — so repeated pan/zoom cannot
 * drift. All screen↔world conversions follow SVG's preserveAspectRatio
 * "xMidYMid meet" mapping exactly, so the world point under the cursor stays
 * fixed to sub-pixel accuracy while zooming.
 *
 * Pure functions only — no DOM — so the maths is unit-testable and reusable
 * by any 2D surface (sheets today; other views later).
 */

export type ViewBox = { x: number; y: number; width: number; height: number };
export type ViewCenterScale = { cx: number; cy: number; scale: number };
export type RectLike = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number };

export const ZOOM_MIN_SCALE = 0.1;
export const ZOOM_MAX_SCALE = 60;

export function baseCenter(base: ViewBox): Point {
  return { x: base.x + base.width / 2, y: base.y + base.height / 2 };
}

export function fitView(base: ViewBox): ViewCenterScale {
  const c = baseCenter(base);
  return { cx: c.x, cy: c.y, scale: 1 };
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(ZOOM_MAX_SCALE, Math.max(ZOOM_MIN_SCALE, scale));
}

export function viewBoxFrom(base: ViewBox, view: ViewCenterScale): ViewBox {
  const width = base.width / view.scale;
  const height = base.height / view.scale;
  return { x: view.cx - width / 2, y: view.cy - height / 2, width, height };
}

function meetScale(rect: RectLike, vb: ViewBox): number {
  return Math.min(rect.width / vb.width, rect.height / vb.height);
}

/** Exact inverse of SVG xMidYMid meet placement of `vb` inside `rect`. */
export function screenToWorld(rect: RectLike, vb: ViewBox, clientX: number, clientY: number): Point {
  const s = meetScale(rect, vb);
  const offX = (rect.width - vb.width * s) / 2;
  const offY = (rect.height - vb.height * s) / 2;
  return {
    x: vb.x + (clientX - rect.left - offX) / s,
    y: vb.y + (clientY - rect.top - offY) / s,
  };
}

/**
 * Zoom by `factor` keeping the world point under (clientX, clientY) pinned to
 * the same screen position. The invariant screenToWorld(after) === p holds to
 * floating-point accuracy (see tests).
 */
export function zoomAt(
  base: ViewBox,
  view: ViewCenterScale,
  factor: number,
  rect: RectLike,
  clientX: number,
  clientY: number,
): ViewCenterScale {
  const scale = clampScale(view.scale * factor);
  const k = scale / view.scale;
  if (k === 1) return view;
  const p = screenToWorld(rect, viewBoxFrom(base, view), clientX, clientY);
  return {
    cx: p.x - (p.x - view.cx) / k,
    cy: p.y - (p.y - view.cy) / k,
    scale,
  };
}

/** Zoom relative to the viewport centre (keyboard zoom). */
export function zoomCentered(
  base: ViewBox,
  view: ViewCenterScale,
  factor: number,
  rect: RectLike,
): ViewCenterScale {
  return zoomAt(base, view, factor, rect, rect.left + rect.width / 2, rect.top + rect.height / 2);
}

/** Pan by exact screen pixels: content follows the pointer 1:1. */
export function panBy(
  base: ViewBox,
  view: ViewCenterScale,
  dxPx: number,
  dyPx: number,
  rect: RectLike,
): ViewCenterScale {
  const s = meetScale(rect, viewBoxFrom(base, view));
  return { cx: view.cx - dxPx / s, cy: view.cy - dyPx / s, scale: view.scale };
}

/**
 * Wheel → zoom factor. Mouse notches step ~12% (CAD convention); trackpads
 * (continuous pixel deltas) zoom smoothly. Line/page delta modes supported.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  let factor: number;
  if (deltaMode === 1) {
    factor = Math.pow(1.12, -deltaY);
  } else if (deltaMode === 2) {
    factor = Math.pow(1.12, -deltaY * 16);
  } else if (Math.abs(deltaY) >= 40) {
    const notches = Math.round(deltaY / 120) || Math.sign(deltaY);
    factor = Math.pow(1.12, -notches);
  } else {
    factor = Math.exp(-deltaY * 0.0022);
  }
  // Guard against pathological per-event deltas.
  return Math.min(3, Math.max(1 / 3, factor));
}

/** Keyboard shortcut guard: never steal keys from form fields or buttons. */
export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A';
}

/**
 * When the Space-held pan gesture may activate.
 *
 * The viewport must be involved (hovered or keyboard-focused). When the
 * pointer is over the viewport, Space pans even if a form field still holds
 * focus — that is the workspace-interaction case (typing stops the moment you
 * reach for the canvas). When the pointer is elsewhere and the user is typing,
 * Space types.
 */
export function spaceHandShortcutActive(state: {
  hovered: boolean;
  focused: boolean;
  typingInField: boolean;
}): boolean {
  const viewportInvolved = state.hovered || state.focused;
  if (!viewportInvolved) return false;
  return state.hovered || !state.typingInField;
}
