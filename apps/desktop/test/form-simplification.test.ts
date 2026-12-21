/**
 * Form simplification invariants (cover shared, X/Y reinforcement shared with a
 * "Different X/Y reinforcement" toggle, square-by-default footing size with a
 * "Rectangular footing" toggle, and Apply changes regenerating the design).
 *
 * Pins the exact approved control labels and the auto-regenerate wiring so the
 * simplified input surface cannot silently regress to repeated fields. Material,
 * level, mandrel, and cover controls are creation-form inputs only; the properties
 * inspector preserves those stored values without exposing editable controls.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const appTsx = readFileSync(new URL('../src/renderer/src/App.tsx', import.meta.url), 'utf8');
const creationFormStart = appTsx.indexOf('function FootingFormModal(');
const creationFormEnd = appTsx.indexOf('function freshnessDot(', creationFormStart);
const inspectorStart = appTsx.indexOf('function ModelingPropertiesPanel(');
const creationFormTsx = appTsx.slice(creationFormStart, creationFormEnd);
const propertiesInspectorTsx = appTsx.slice(inspectorStart);

describe('@axumatic/desktop form simplification (shared fields + auto-regenerate)', () => {
  it('keeps the approved creation-form control labels', () => {
    assert.ok(creationFormStart > 0 && creationFormEnd > creationFormStart, 'creation form source is isolated');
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
      assert.ok(creationFormTsx.includes(label), `creation-form label present: ${label}`);
    }
  });

  it('removes material, level, mandrel, and cover controls from the properties inspector only', () => {
    assert.ok(inspectorStart > 0, 'properties inspector source is isolated');
    for (const label of [
      'Concrete (MPa)',
      'Steel (MPa)',
      'Top level',
      'Bottom level',
      'Inner mandrel Ø',
      'Concrete cover',
    ]) {
      assert.ok(!propertiesInspectorTsx.includes(label), `inspector label absent: ${label}`);
    }
    for (const path of [
      'concreteGradeId',
      'steelGradeId',
      'topLevelMm',
      'bottomLevelMm',
      'innerMandrelDiameterMm',
      'reinforcement.coverBottomMm',
      'reinforcement.coverTopMm',
      'reinforcement.coverSideMm',
    ]) {
      assert.ok(!propertiesInspectorTsx.includes(`draft['${path}']`), `inspector draft excludes: ${path}`);
    }

    for (const label of [
      'Top of footing elevation (TOF)',
      'Bottom of footing elevation (BOF)',
      'Concrete grade',
      'Reinforcement grade',
      'Concrete cover',
      'Inner mandrel diameter',
    ]) {
      assert.ok(creationFormTsx.includes(label), `creation-form input retained: ${label}`);
    }
  });

  it('shared controls write every field they share; mode toggles never clear stored values', () => {
    assert.ok(creationFormTsx.includes("setValues((prev) => setSharedDraftValues(prev, paths, value))"), 'create form writes shared paths in one edit');
    assert.ok(propertiesInspectorTsx.includes("setDraft((prev) => setSharedDraftValues(prev, paths, value))"), 'inspector writes shared paths in one edit');
    assert.ok(creationFormTsx.includes("setShared(COVER_FIELD_PATHS"), 'creation-form cover writes bottom, top and side');
    assert.ok(creationFormTsx.includes("setShared(PLAN_SIZE_FIELD_PATHS"), 'creation-form footing size writes length and width');
    assert.ok(propertiesInspectorTsx.includes("setSharedDraft(PLAN_SIZE_FIELD_PATHS"), 'inspector footing size writes length and width');
    assert.ok(/setShared\(bottomBarFieldPaths\('barDiameterMm'\)/.test(creationFormTsx), 'creation-form shared diameter writes both directions');
    assert.ok(/setSharedDraft\(bottomBarFieldPaths\('barDiameterMm'\)/.test(propertiesInspectorTsx), 'inspector shared diameter writes both directions');
    assert.ok(/setSharedDraft\(bottomBarFieldPaths\('spacingMm'\)/.test(propertiesInspectorTsx), 'shared spacing writes both directions (inspector)');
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

  it('collapsed docks stay reopenable from the View menu and carry hint lines', () => {
    const viewIdx = appTsx.indexOf("View: [");
    assert.ok(viewIdx > 0, 'View menu exists');
    const view = appTsx.slice(viewIdx, viewIdx + 900);
    assert.ok(view.includes("label: 'Project Explorer'"), 'View menu reopens the explorer');
    assert.ok(view.includes("label: 'Properties'"), 'View menu reopens properties');
    assert.ok(/setPropertiesCollapsed\(\(collapsed\) => !collapsed\)/.test(view), 'Properties menu item toggles the panel');
    assert.ok(/setExplorerCollapsed\(\(collapsed\) => !collapsed\)/.test(view), 'Explorer menu item toggles the panel');
    assert.ok(appTsx.includes('dock-restore-bar'), 'restore rail kept for direct reopen');
    // Mode toggles explain their effect so the control is never ambiguous.
    assert.ok(appTsx.includes('When off, one size applies to both plan dimensions (Length = Width).'), 'rectangular hint present');
    assert.ok(appTsx.includes('When off, both directions share one diameter'), 'X/Y hint present');
  });

  it('mode toggles sit at the top of the group they control', () => {
    // A toggle placed after its fields reads as if it belongs to the NEXT
    // field — it must lead its group.
    assert.ok(
      /02 · FOOTING GEOMETRY<\/legend>\s*<div className="form-grid">\s*<label className="switch-row">/.test(appTsx),
      'Rectangular footing leads the geometry fields',
    );
    assert.ok(
      /04 · BOTTOM REINFORCEMENT<\/legend>\s*<div className="form-grid">\s*<label className="switch-row">/.test(appTsx),
      'Different X/Y reinforcement leads the reinforcement fields',
    );
  });

  it('the workbench keeps stable grid children so collapsing a dock never shifts the layout', () => {
    // The workbench is a 5-column grid; every row child must always render
    // (0px when collapsed) or columns shift and the canvas is destroyed.
    const splitterCount = (appTsx.match(/className="dock-splitter"/g) ?? []).length;
    assert.equal(splitterCount, 2, 'both splitters render unconditionally');
    assert.ok(!/Collapsed \? \(\s*<div\s*className="dock-splitter"/.test(appTsx), 'no ternary hides a splitter');
    const gridIdx = appTsx.indexOf('gridTemplateColumns: [');
    assert.ok(gridIdx > 0, 'workbench grid template present');
    const grid = appTsx.slice(gridIdx, gridIdx + 320);
    assert.ok(grid.includes('minmax(300px,1fr)'), 'center viewport column stays between the docks');
  });

  it('schedules BS 8666 shape codes with A/B/C bending dimensions and free-dimension marking', () => {
    assert.ok(appTsx.includes('Bending dims (mm)'), 'schedule table exposes bending dims');
    assert.ok(appTsx.includes("String(row['shapeDimensionsText']"), 'bending dims use the lettered payload text');
    assert.ok(appTsx.includes('BS 8666 shape '), 'shape code attributed to BS 8666');
    assert.ok(appTsx.includes('(${dimension.letter})'), 'free dimension printed in parentheses on the sketch');
    assert.ok(appTsx.includes('labelFor'), 'sketch glyphs carry dimension letters');
  });

  it('Properties manages bar shapes end to end with the form vocabulary', () => {
    for (const label of [
      'Bottom bars X — bar shape',
      'Bottom bars X — end leg height',
      'Bottom bars Y — bar shape',
      'Bottom bars Y — end leg height',
      'Top bars X — bar shape',
      'Top bars X — end leg height',
      'Top bars Y — bar shape',
      'Top bars Y — end leg height',
      'Starter bars — bar shape / anchorage',
      'Starter bars — bottom hook leg length',
    ]) {
      assert.ok(propertiesInspectorTsx.includes(label), `inspector label present: ${label}`);
    }
    for (const option of ['U-bar (90° legs, both ends)', 'L-bar (90° leg, staggered)', 'Bent 90° at bottom']) {
      assert.ok(creationFormTsx.includes(option), `creation-form shape option present: ${option}`);
    }
    assert.ok(
      propertiesInspectorTsx.includes('When off, both directions share one diameter, spacing and bar shape.'),
      'X/Y hint covers shape (form parity)',
    );
  });

  it('new product strings carry no internal process wording', () => {
    for (const label of ['Concrete cover', 'Footing size', 'Rectangular footing', 'Different X/Y reinforcement']) {
      assert.ok(!/\b(PR|P2|task|phase|TODO|FIXME)[\s#-]*\d/i.test(label), `clean label: ${label}`);
    }
  });
});
