import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildExplorerTree,
  computeModelSummary,
  ELEMENT_TYPE_REGISTRY,
  type TreeElementInput,
} from '../src/renderer/src/modeling-tree.ts';

const footingInput = (mark: string): TreeElementInput => ({
  objectId: `obj-${mark}`,
  humanMark: mark,
  elementType: 'isolated-footing',
  authoritativeInput: {
    planLengthMm: 2400,
    planWidthMm: 1800,
    thicknessMm: 400,
    topLevelMm: -150,
    bottomLevelMm: -550,
    column: { lengthMm: 400, widthMm: 400, pedestalHeightMm: 300 },
  },
  freshness: 'none',
});

describe('explorer tree model (Screen 04 sidebar)', () => {
  it('registry: footings available; future modules registered but hidden (PR-008)', () => {
    const byKey = new Map(ELEMENT_TYPE_REGISTRY.map((d) => [d.key, d]));
    assert.equal(byKey.get('isolated-footing')?.available, true);
    assert.equal(byKey.get('column')?.folderLabel, 'Columns');
    assert.equal(byKey.get('beam')?.folderLabel, 'Beams');
    assert.equal(byKey.get('slab')?.folderLabel, 'Slabs');
    assert.equal(byKey.get('stairs')?.folderLabel, 'Stairs');
    for (const key of ['column', 'beam', 'slab', 'stairs']) {
      assert.equal(byKey.get(key)?.available, false, `${key} must stay hidden until its module ships`);
    }
    assert.equal(byKey.get('isolated-footing')?.icon, 'tree-footing');
    assert.equal(byKey.get('column')?.icon, 'tree-column');
  });

  it('builds the design tree: Project → Structures → Footings [count] → elements with descriptors', () => {
    const tree = buildExplorerTree({ projectName: 'Office_Building', elements: [footingInput('F1')] });
    assert.equal(tree.root.kind, 'project');
    assert.equal(tree.root.projectName, 'Office_Building');
    const structures = tree.root.children.find((n) => n.id === 'folder:structures');
    assert.ok(structures && structures.kind === 'folder');
    assert.equal(structures.count, 1);
    const footings = structures.children.find((n) => n.id === 'folder:isolated-footing');
    assert.ok(footings && footings.kind === 'folder');
    assert.equal(footings.label, 'Footings');
    assert.equal(footings.icon, 'tree-footing');
    assert.equal(footings.count, 1);
    const element = footings.children[0];
    assert.ok(element && element.kind === 'element');
    assert.equal(element.mark, 'F1');
    assert.equal(element.descriptor, '[Isolated 2.4×1.8]');
    const documents = tree.root.children.find((n) => n.id === 'folder:documents');
    assert.ok(documents && documents.kind === 'folder');
    assert.equal(documents.label, 'Drawings & Reports');
  });

  it('hides unregistered-as-available element types entirely (PR-008)', () => {
    const beam: TreeElementInput = { ...footingInput('B1'), elementType: 'beam', objectId: 'obj-beam' };
    const tree = buildExplorerTree({ projectName: 'P', elements: [footingInput('F1'), beam] });
    const structures = tree.root.children.find((n) => n.id === 'folder:structures');
    assert.ok(structures && structures.kind === 'folder');
    assert.equal(structures.children.length, 1, 'only available types get folders');
    assert.equal(structures.children[0]?.id, 'folder:isolated-footing');
  });

  it('collapses a long tail into the design group row (F4 – F9 [Standard] 6)', () => {
    const many = Array.from({ length: 14 }, (_, i) => footingInput(`F${i + 1}`));
    const tree = buildExplorerTree({ projectName: 'P', elements: many });
    const structures = tree.root.children.find((n) => n.id === 'folder:structures');
    assert.ok(structures && structures.kind === 'folder');
    const footings = structures.children.find((n) => n.id === 'folder:isolated-footing');
    assert.ok(footings && footings.kind === 'folder');
    assert.equal(footings.children.length, 9, '8 visible rows + 1 group row');
    const group = footings.children[8];
    assert.ok(group && group.kind === 'group');
    assert.equal(group.label, 'F9 – F14 [Standard]');
    assert.equal(group.count, 6);
  });

  it('model summary: members, concrete volume from geometry, steel only from generated schedules', () => {
    const summary = computeModelSummary([footingInput('F1'), footingInput('F2')]);
    assert.equal(summary.memberCount, 2);
    // 2 × (2.4 × 1.8 × 0.4 + 0.4 × 0.4 × 0.3) = 2 × 1.776 m³
    assert.equal(summary.concreteVolumeM3, 3.55);
    assert.equal(summary.reinforcementSteelKg, null, 'no fabricated steel without schedules');
    const withSteel = computeModelSummary([
      { ...footingInput('F1'), reinforcementSteelKg: 1253.8 },
      footingInput('F2'),
    ]);
    assert.equal(withSteel.reinforcementSteelKg, 1253.8);
  });
});
