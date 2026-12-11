import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  buildRebarTubeMesh,
  point3,
  sampleFilletedBarCenterline3D,
} from '@axumatic/engineering-geometry';
import {
  createFootingSceneThreeGroup,
  createThreeRebarBufferGeometry,
  createTranslucentConcreteBoxMesh,
} from '../src/index.ts';

describe('@axumatic/viewer-3d (three 0.187.0 + @axumatic/engineering-geometry integration)', () => {
  it('builds valid THREE.BufferGeometry rebar cages and translucent concrete footing envelopes', () => {
    const centerline = sampleFilletedBarCenterline3D({
      centerlineCornerVerticesMm: [
        point3(58, 100, 350),
        point3(58, 100, 58),
        point3(1942, 100, 58),
        point3(1942, 100, 350),
      ],
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
    });
    const tube = buildRebarTubeMesh({
      centerlinePointsMm: centerline,
      barDiameterMm: 16,
      radialSegments: 8,
    });

    const threeGeo = createThreeRebarBufferGeometry(tube);
    assert.equal(threeGeo.getAttribute('position')?.count, tube.vertexCount);
    assert.ok(threeGeo.boundingBox);
    assert.ok(threeGeo.boundingBox.min.x >= 49.9);
    assert.ok(threeGeo.boundingBox.max.x <= 1950.1);

    const concreteMesh = createTranslucentConcreteBoxMesh({
      min: point3(0, 0, 0),
      max: point3(2000, 2000, 450),
    });
    assert.equal(concreteMesh.position.x, 1000);
    assert.equal(concreteMesh.position.y, 1000);
    assert.equal(concreteMesh.position.z, 225);
  });
});

// ---------------------------------------------------------------------------
// PR-004 3D scene: concrete envelopes + rebar tube meshes from the payload.
// ---------------------------------------------------------------------------

describe('@axumatic/viewer-3d footing 3D scene (PR-004 view fixtures)', () => {
  it('builds a Three.js group with concrete solids and one tube mesh per rebar bar', () => {
    const scene = {
      frame: 'local-plan-frame (origin at plan center, Z up from the footing bottom face)',
      solids: [
        {
          role: 'footing',
          concreteGradeId: 'C25',
          cornersMm: [
            [-1200, -900, 0], [1200, -900, 0], [1200, 900, 0], [-1200, 900, 0],
            [-1200, -900, 400], [1200, -900, 400], [1200, 900, 400], [-1200, 900, 400],
          ],
        },
        {
          role: 'column',
          concreteGradeId: 'C25',
          cornersMm: [
            [-200, -200, 400], [200, -200, 400], [200, 200, 400], [-200, 200, 400],
            [-200, -200, 700], [200, -200, 700], [200, 200, 700], [-200, 200, 700],
          ],
        },
      ],
      rebarBars: [
        {
          barMark: '01', direction: 'alongLength', layer: 'lower', barDiameterMm: 16, shapeKey: 'k1',
          centerlineMm: [[-1150, -844, 58], [1150, -844, 58]],
        },
        {
          barMark: '01', direction: 'alongLength', layer: 'lower', barDiameterMm: 16, shapeKey: 'k1',
          centerlineMm: [[-1150, 844, 58], [1150, 844, 58]],
        },
        {
          barMark: '02', direction: 'alongWidth', layer: 'upper', barDiameterMm: 12, shapeKey: 'k2',
          centerlineMm: [[-844, -850, 72], [-844, 850, 72]],
        },
      ],
    } as const;

    const group = createFootingSceneThreeGroup(scene as never);

    assert.equal(group.name, 'axumatic-footing-scene');
    // 2 concrete solids + 3 bars = 5 meshes.
    assert.equal(group.children.length, 5);
    assert.equal(group.children.filter((c) => c.name === 'concrete-footing').length, 1);
    assert.equal(group.children.filter((c) => c.name === 'concrete-column').length, 1);
    assert.equal(group.children.filter((c) => c.name.startsWith('bar-01-lower')).length, 2);
    assert.equal(group.children.filter((c) => c.name.startsWith('bar-02-upper')).length, 1);

    // Bounds cover the full footing envelope (mm, Z from 0 to 700).
    const bounds = new THREE.Box3().setFromObject(group);
    assert.ok(bounds.min.x < -1100 && bounds.max.x > 1100);
    assert.ok(bounds.min.z < 10 && bounds.max.z > 690);
  });
});


describe('@axumatic/viewer-3d optional feature coverage (spec §9/§13)', () => {
  it('renders blinding, pedestal and starter bars as separate solids/tubes when enabled', async () => {
    const { createFootingSceneThreeGroup } = await import('../src/index.ts');
    const scene = {
      schema: 'axumatic.isolated-footing.scene-3d/v1',
      units: 'mm',
      sourceInputFingerprint: 'f'.repeat(64),
      solids: [
        {
          role: 'blinding',
          concreteGradeId: null,
          cornersMm: [[-1300, -1000, -50], [1300, -1000, -50], [1300, 1000, -50], [-1300, 1000, -50], [-1300, -1000, 0], [1300, -1000, 0], [1300, 1000, 0], [-1300, 1000, 0]],
        },
        {
          role: 'footing',
          concreteGradeId: 'C25',
          cornersMm: [[-1200, -900, 0], [1200, -900, 0], [1200, 900, 0], [-1200, 900, 0], [-1200, -900, 400], [1200, -900, 400], [1200, 900, 400], [-1200, 900, 400]],
        },
        {
          role: 'pedestal',
          concreteGradeId: 'C25',
          cornersMm: [[-450, -450, 400], [450, -450, 400], [450, 450, 400], [-450, 450, 400], [-450, -450, 700], [450, -450, 700], [450, 450, 700], [-450, 450, 700]],
        },
      ],
      rebarBars: [
        {
          role: 'mat-bar',
          mat: 'top',
          barMark: 'T1',
          barDiameterMm: 12,
          centerlineMm: [[-1150, -400, 372], [1150, -400, 372]],
          hookEndMm: null,
          hookStartMm: null,
          bendPositionsMm: [],
          innerMandrelDiameterMm: 64,
          cutLengthMm: 2300,
        },
        {
          role: 'starter-bar',
          mat: null,
          barMark: 'S1',
          barDiameterMm: 16,
          centerlineMm: [[-240, -240, 300], [-240, -240, 700]],
          hookEndMm: null,
          hookStartMm: null,
          bendPositionsMm: [],
          innerMandrelDiameterMm: 64,
          cutLengthMm: 400,
        },
      ],
    } as never;
    const group = createFootingSceneThreeGroup(scene as never);
    assert.ok(group.children.length >= 5, `expected >=5 meshes, got ${group.children.length}`);
  });
});
