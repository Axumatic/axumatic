import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildRebarTubeMesh,
  point3,
  sampleFilletedBarCenterline3D,
} from '@axumatic/engineering-geometry';
import {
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
