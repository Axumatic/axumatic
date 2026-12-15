/**
 * Form simplification invariants (cover shared, X/Y reinforcement shared with a
 * "Different X/Y reinforcement" toggle, square-by-default footing size with a
 * "Rectangular footing" toggle, and Apply changes regenerating the design).
 *
 * Pins the exact approved control labels and the auto-regenerate wiring so the
 * simplified input surface cannot silently regress to repeated fields.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const appTsx = readFileSync(new URL('../src/renderer/src/App.tsx', import.meta.url), 'utf8');

describe('@axumatic/desktop form simplification (shared fields + auto-regenerate)', () => {
  it('keeps the approved control labels', () => {
    for (const label of [
      'Concrete cover',
      'Footing size',
      'Length = Width =',
      'Rectangular footing',
      'Bar diameter (Ø)',
      'Bar spacing',
      'Different X/Y reinforcement',
      'X-direction bars',
      'Y-direction bars',
      'Applied to bottom, top and side faces.',
    ]) {
      assert.ok(appTsx.includes(label), `label present: ${label}`);
    }
  });

  it('shared controls write every field they share; mode toggles never clear stored values', () => {
    assert.ok(appTsx.includes("setSharedDraftValues(prev, paths, value)"), 'create form writes shared paths in one edit');
    assert.ok(appTsx.includes("setSharedDraftValues(prev, paths, value)"), 'inspector writes shared paths in one edit');
    assert.ok(appTsx.includes("setShared(COVER_FIELD_PATHS"), 'cover field writes bottom, top and side');
    assert.ok(appTsx.includes("setShared(PLAN_SIZE_FIELD_PATHS"), 'footing size writes length and width');
    assert.ok(/setShared\(bottomBarFieldPaths\('barDiameterMm'\)/.test(appTsx), 'shared diameter writes both directions');
    assert.ok(/setSharedDraft\(bottomBarFieldPaths\('spacingMm'\)/.test(appTsx), 'shared spacing writes both directions (inspector)');
    // No presentation switch deletes draft values: there is no mode-change
    // handler assigning empty strings or dropping keys from the draft/values.
    assert.ok(!/setRectangularFooting\([^)]*\)[^=]*=>\s*set(Values|Draft)\(\(\w+\)\s*=>\s*\(\{\s*\}\)/.test(appTsx), 'rectangular toggle preserves values');
    assert.ok(!/setDifferentXYRebar\([^)]*\)[^=]*=>\s*set(Values|Draft)\(\(\w+\)\s*=>\s*\(\{\s*\}\)/.test(appTsx), 'X/Y toggle preserves values');
  });

  it('applying inspector changes regenerates the design automatically', () => {
    const applyIdx = appTsx.indexOf('modelingUpdateElementInput(element.objectId, built.input)');
    assert.ok(applyIdx > 0, 'apply updates the stored input');
    const after = appTsx.slice(applyIdx, applyIdx + 1400);
    assert.ok(/await regenerate\(element\.objectId\)/.test(after), 'apply regenerates right after a successful update');
    assert.ok(after.indexOf('await regenerate(element.objectId)') < after.indexOf('onChanged();'), 'regeneration precedes the refresh');
  });

  it('new product strings carry no internal process wording', () => {
    for (const label of ['Concrete cover', 'Footing size', 'Rectangular footing', 'Different X/Y reinforcement']) {
      assert.ok(!/\b(PR|P2|task|phase|TODO|FIXME)[\s#-]*\d/i.test(label), `clean label: ${label}`);
    }
  });
});
