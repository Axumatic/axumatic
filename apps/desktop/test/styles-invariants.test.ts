/**
 * Presentation invariants for the renderer stylesheet (review fixes).
 *
 * Pins two light-theme regressions:
 *  1. Field rules must use the `background-color` longhand — a `background`
 *     shorthand resets `background-repeat` to `repeat` and tiles the select
 *     chevron across the whole field (the zigzag seen on Concrete/Steel
 *     dropdowns in the light theme).
 *  2. The project explorer folder caret is the professional chevron shared
 *     with the properties inspector (11x11 round-cap stroke), not a text glyph.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const stylesCss = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8');
const appTsx = readFileSync(new URL('../src/renderer/src/App.tsx', import.meta.url), 'utf8');

describe('@axumatic/desktop renderer style invariants (light theme + explorer tree)', () => {
  it('checkbox switches use the clay engaged state with background-color longhands', () => {
    // Brand law: engaged states use clay #DF895E (exact, both themes); controls
    // are real UI (track + thumb), never native accent-color checkboxes.
    assert.ok(/input\[type='checkbox'\]:checked\s*\{[^}]*background-color: #df895e/.test(stylesCss), 'checked switch fills clay');
    assert.ok(/input\[type='checkbox'\]::after/.test(stylesCss), 'switch renders a thumb');
    assert.ok(/input\[type='checkbox'\]\s*\{[^}]*appearance: none/.test(stylesCss), 'native checkbox appearance replaced');
    assert.ok(!/input\[type='checkbox'\][^{]*\{[^}]*\baccent-color:/.test(stylesCss), 'no accent-color reliance');
    for (const m of stylesCss.matchAll(/input\[type='checkbox'\][^{]*\{([^}]*)\}/g)) {
      assert.ok(!/(^|\n)\s*background:\s/.test(m[1]!), 'switch rules use background-color longhand');
    }
  });

  it('renders closed sheet shapes as polygons so every edge is stroked', () => {
    // SVG <polyline> never draws the closing segment (last→first), which
    // silently dropped one edge of every closed shape (the missing left edge
    // of the footing outline and support boxes). Closed shapes must be
    // <polygon>; open runs stay <polyline>.
    assert.ok(/primitive\.closed\s*\?\s*\(\s*<polygon/.test(appTsx), 'closed primitives render as <polygon>');
    assert.ok(/:\s*\(\s*<polyline/.test(appTsx), 'open primitives stay <polyline>');
  });

  it('keeps light-theme field backgrounds on the longhand so select arrows never tile', () => {
    const block = /:root\[data-theme='light'\] input,\s*:root\[data-theme='light'\] select,\s*:root\[data-theme='light'\] textarea \{([^}]*)\}/.exec(stylesCss);
    assert.ok(block, 'light input/select/textarea rule exists');
    assert.ok(block[1]!.includes('background-color: #ffffff'), 'light fields use background-color');
    assert.ok(!/(^|\n)\s*background:\s/.test(block[1]!), 'no background shorthand in that rule');

    // The shared select spec pins the non-tiling longhand; themed overrides may
    // replace the background-image layers only, never with a `background`
    // shorthand (which silently resets background-repeat to `repeat`).
    assert.ok(/select\s*\{[^}]*background-repeat: no-repeat/.test(stylesCss), 'base select pins background-repeat: no-repeat');
    for (const m of stylesCss.matchAll(/([^{}]+)\{([^}]*background-image[^}]*)\}/g)) {
      const selector = m[1]!.trim();
      if (!/select/.test(selector) || /\.form-field|\.setting-control/.test(selector)) continue;
      assert.ok(
        !/(^|\n)\s*background:\s/.test(m[2]!),
        `select rule "${selector.replace(/\s+/g, ' ')}" must not use a background shorthand`,
      );
    }
  });

  it('draws the explorer folder caret as the inspector chevron, not a text glyph', () => {
    assert.ok(appTsx.includes('className="tree-caret-chevron"'), 'tree caret uses the chevron svg');
    assert.ok(!/tree-caret\$\{isOpen \? ' open' : ''\}"[^>]*>\s*▸/.test(appTsx), 'no text caret glyph');
    assert.ok(stylesCss.includes('.tree-caret-chevron'), 'chevron styles exist');
    assert.ok(stylesCss.includes('.tree-caret.open .tree-caret-chevron'), 'open state rotates the chevron');
  });

  it('lets the creation and workspace previews use the available width and bottom space', () => {
    assert.ok(
      /\.footing-form-body\s*\{[^}]*grid-template-columns:\s*minmax\(380px,\s*0\.75fr\)\s*minmax\(0,\s*1\.25fr\)/s.test(stylesCss),
      'creation preview receives a larger share of the dialog width',
    );
    assert.ok(
      /\.footing-form-body\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)/s.test(stylesCss),
      'creation form and preview share the full available height',
    );
    assert.ok(/\.preview-stage\s*\{[^}]*flex:\s*1 1 0/s.test(stylesCss), 'preview stage grows into unused lower space');
    assert.ok(/\.workbench\s*\{[^}]*height:\s*100%/s.test(stylesCss), 'workspace grid fills the available height');
    assert.ok(/\.viewport\s*\{[^}]*height:\s*100%/s.test(stylesCss), 'workspace preview fills the grid row');
  });
});
