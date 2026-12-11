import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  fitView,
  isEditableTarget,
  panBy,
  screenToWorld,
  spaceHandShortcutActive,
  viewBoxFrom,
  wheelZoomFactor,
  zoomAt,
  zoomCentered,
  ZOOM_MAX_SCALE,
  ZOOM_MIN_SCALE,
  type ViewBox,
} from '../src/renderer/src/viewport-2d-math.ts';

// A sheet window (SVG space) on a letterboxed screen rect — deliberately a
// different aspect so the xMidYMid meet maths is actually exercised.
const base: ViewBox = { x: -1200, y: -775, width: 2400, height: 1550 };
const rect = { left: 40, top: 80, width: 800, height: 600 };

describe('viewport-2d navigation maths', () => {
  it('fit view reconstructs the base window exactly at 100%', () => {
    const view = fitView(base);
    assert.equal(view.scale, 1);
    const vb = viewBoxFrom(base, view);
    assert.equal(vb.x, base.x);
    assert.equal(vb.y, base.y);
    assert.equal(vb.width, base.width);
    assert.equal(vb.height, base.height);
  });

  it('zoom keeps the world point under the cursor pinned (sub-1e-9 precision)', () => {
    let view = fitView(base);
    const screenX = rect.left + rect.width * 0.72;
    const screenY = rect.top + rect.height * 0.31;
    // Zoom in hard, in several steps, always anchored at the same screen point.
    for (let i = 0; i < 6; i += 1) {
      const before = screenToWorld(rect, viewBoxFrom(base, view), screenX, screenY);
      view = zoomAt(base, view, 1.35, rect, screenX, screenY);
      const after = screenToWorld(rect, viewBoxFrom(base, view), screenX, screenY);
      assert.ok(Math.abs(after.x - before.x) < 1e-9, `x drift ${Math.abs(after.x - before.x)}`);
      assert.ok(Math.abs(after.y - before.y) < 1e-9, `y drift ${Math.abs(after.y - before.y)}`);
    }
    // And zooming back out restores the same anchor.
    for (let i = 0; i < 6; i += 1) {
      view = zoomAt(base, view, 1 / 1.35, rect, screenX, screenY);
    }
    assert.ok(Math.abs(view.scale - 1) < 1e-9, 'round trip returns to fit scale');
    assert.ok(Math.abs(view.cx - (base.x + base.width / 2)) < 1e-9);
  });

  it('pan tracks the pointer exactly, 1 screen pixel at a time', () => {
    const view = fitView(base);
    const p1 = screenToWorld(rect, viewBoxFrom(base, view), 300, 300);
    const panned = panBy(base, view, 120, -80, rect);
    const p2 = screenToWorld(rect, viewBoxFrom(base, panned), 300 + 120, 300 - 80);
    assert.ok(Math.abs(p2.x - p1.x) < 1e-9, 'content follows the pointer horizontally');
    assert.ok(Math.abs(p2.y - p1.y) < 1e-9, 'content follows the pointer vertically');
  });

  it('zoom scale is clamped at both ends', () => {
    let view = { cx: 0, cy: 0, scale: 1 };
    for (let i = 0; i < 200; i += 1) view = zoomCentered(base, view, 1.5, rect);
    assert.equal(view.scale, ZOOM_MAX_SCALE);
    for (let i = 0; i < 400; i += 1) view = zoomCentered(base, view, 1 / 1.5, rect);
    assert.equal(view.scale, ZOOM_MIN_SCALE);
  });

  it('wheel deltas: mouse notches step, trackpads glide', () => {
    const mouseUp = wheelZoomFactor(-120, 0);
    assert.ok(mouseUp > 1.05 && mouseUp < 1.2, `mouse notch in ≈ 1.12, got ${mouseUp}`);
    const mouseDown = wheelZoomFactor(120, 0);
    assert.ok(mouseDown < 1 / 1.05, 'mouse notch out');
    const trackpad = wheelZoomFactor(-3, 0);
    assert.ok(trackpad > 1 && trackpad < 1.02, `trackpad glides smoothly, got ${trackpad}`);
    assert.ok(wheelZoomFactor(1, 1) < 1, 'line mode scrolls out');
    assert.ok(Math.abs(wheelZoomFactor(1e6, 0) - 1 / 3) < 1e-9, 'pathological deltas are clamped');
  });

  it('keyboard shortcuts never steal keys from form fields or buttons', () => {
    assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableTarget({ tagName: 'textarea' }), true);
    assert.equal(isEditableTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableTarget({ tagName: 'button' }), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' }), false);
    assert.equal(isEditableTarget({ tagName: 'svg' }), false);
    assert.equal(isEditableTarget(null), false);
  });

  it('Space-held pan activates over the surface even while a field has focus', () => {
    // The workspace case: pointer over a sheet, focus still in a form field.
    assert.equal(
      spaceHandShortcutActive({ hovered: true, focused: false, typingInField: true }),
      true,
    );
    // Surface focused (clicked first), nothing typing.
    assert.equal(
      spaceHandShortcutActive({ hovered: false, focused: true, typingInField: false }),
      true,
    );
    // Hovering the surface while typing: pan wins (reaching for the canvas).
    assert.equal(
      spaceHandShortcutActive({ hovered: true, focused: true, typingInField: true }),
      true,
    );
    // Typing with the pointer elsewhere: Space types.
    assert.equal(
      spaceHandShortcutActive({ hovered: false, focused: false, typingInField: true }),
      false,
    );
    // Not interacting with the viewport at all: no shortcut.
    assert.equal(
      spaceHandShortcutActive({ hovered: false, focused: false, typingInField: false }),
      false,
    );
  });
});
