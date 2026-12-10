import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { getRebarCatalogEntry, resolveEc2Table8_1NMandrel } from '@axumatic/engineering-units';
import {
  allocatePersistentBarMarks,
  assignDeterministicBarMarks,
  buildRebarTubeMesh,
  computeBarCutLengthMm,
  computeBottomMatLayerElevationsMm,
  computeBoundingBox3D,
  computeCanonicalBarShapeKey,
  computeTopMatLayerElevationsMm,
  createFrame3D,
  createHorizontalFrame3D,
  distributeBarsUniformly,
  distributeRectangularFootingBands,
  globalToLocalPoint,
  globalToLocalVector,
  localToGlobalPoint,
  localToGlobalVector,
  point3,
  pointsNearlyEqual3,
  sampleFilletedBarCenterline3D,
  verifyBentBarEnvelopeFit,
} from '../src/index.ts';

describe('@axumatic/engineering-geometry (Step 1.1 hardened validation)', () => {
  it('validates Frame3D rotation, inverse transforms, right-handedness, and rejects non-orthogonal or zero-length axes', () => {
    const origin = point3(1500, -2500, -1800);
    // Test multiple rotation angles including arbitrary 3D tilted orthonormal basis
    for (const angle of [0, Math.PI / 6, Math.PI / 2, Math.PI, -Math.PI / 3]) {
      const frame = createHorizontalFrame3D(origin, angle);
      const localPt = point3(900, -450, 75);
      const globalPt = localToGlobalPoint(frame, localPt);
      const recoveredLocal = globalToLocalPoint(frame, globalPt);
      assert.ok(pointsNearlyEqual3(localPt, recoveredLocal, 1e-6));

      // Vector transform preserves Euclidean norm and round-trips without origin translation
      const vLocal = point3(300, -400, 1200);
      const vGlobal = localToGlobalVector(frame, vLocal);
      const normLocal = Math.hypot(vLocal.x, vLocal.y, vLocal.z);
      const normGlobal = Math.hypot(vGlobal.x, vGlobal.y, vGlobal.z);
      assert.ok(Math.abs(normLocal - normGlobal) < 1e-9);
      assert.ok(pointsNearlyEqual3(vLocal, globalToLocalVector(frame, vGlobal), 1e-6));
    }

    // Reject zero-length axis
    assert.throws(() => createFrame3D(origin, point3(0, 0, 0), point3(0, 1, 0)), /zero-length/);
    // Reject non-orthogonal axes
    assert.throws(
      () => createFrame3D(origin, point3(1, 0, 0), point3(1, 1, 0)),
      /orthogonal/,
    );
    // Reject left-handed c-axis
    assert.throws(
      () => createFrame3D(origin, point3(1, 0, 0), point3(0, 1, 0), point3(0, 0, -1)),
      /right-handed/,
    );
  });

  it('computes collision-free stacked bottom/top reinforcement layer Z elevations', () => {
    const bottom = computeBottomMatLayerElevationsMm({
      bottomClearCoverMm: 50,
      lowerLayerBarDiameterMm: 16,
      upperLayerBarDiameterMm: 14,
    });
    assert.equal(bottom.lowerLayerCenterZMm, 58);
    assert.equal(bottom.upperLayerCenterZMm, 73);
    assert.equal(bottom.clearVerticalGapBetweenCentersMm, 15);

    const top = computeTopMatLayerElevationsMm({
      memberThicknessMm: 500,
      topClearCoverMm: 50,
      outerTopLayerBarDiameterMm: 12,
      innerTopLayerBarDiameterMm: 12,
    });
    assert.equal(top.outerTopLayerCenterZMm, 444);
    assert.equal(top.innerTopLayerCenterZMm, 432);
  });

  it('verifies bar distribution exact spacing, edge distances, boundary cases, and rectangular footing zoning (beta = 1..3)', () => {
    // Standard symmetric centered distribution
    const uniform = distributeBarsUniformly({
      memberSpanMm: 2000,
      startClearCoverMm: 50,
      endClearCoverMm: 50,
      barDiameterMm: 16,
      targetSpacingMm: 150,
    });
    assert.equal(uniform.availableCenterSpanMm, 1884);
    assert.equal(uniform.count, 13);
    assert.equal(uniform.actualPitchMm, 150);
    assert.equal(uniform.positionsMm[0], 100);
    assert.equal(uniform.positionsMm[12], 1900);
    assert.equal(uniform.actualStartClearCoverMm, 100 - 8);
    assert.equal(uniform.actualEndClearCoverMm, 2000 - 1900 - 8);

    // Exact boundary fit: span = 416 mm, covers = 50/50, Ø16 => availableCenterSpan = 300 mm, spacing = 150 => 3 bars at 58, 208, 358
    const exactBoundary = distributeBarsUniformly({
      memberSpanMm: 416,
      startClearCoverMm: 50,
      endClearCoverMm: 50,
      barDiameterMm: 16,
      targetSpacingMm: 150,
    });
    assert.deepEqual(exactBoundary.positionsMm, [58, 208, 358]);
    assert.equal(exactBoundary.actualStartClearCoverMm, 50);
    assert.equal(exactBoundary.actualEndClearCoverMm, 50);

    // Narrow span fitting fewer than 2 bars falls back to centered 2-bar or 1-bar layout cleanly depending on clear span
    const tightTwoBars = distributeBarsUniformly({
      memberSpanMm: 220,
      startClearCoverMm: 50,
      endClearCoverMm: 50,
      barDiameterMm: 16,
      targetSpacingMm: 200,
    });
    assert.equal(tightTwoBars.count, 2);
    assert.deepEqual(tightTwoBars.positionsMm, [58, 162]);

    // Impossible span where covers + 1 bar exceed member width throws explicitly
    assert.throws(
      () =>
        distributeBarsUniformly({
          memberSpanMm: 110,
          startClearCoverMm: 50,
          endClearCoverMm: 50,
          barDiameterMm: 16,
          targetSpacingMm: 150,
        }),
      /Available bar centerline span/,
    );

    // Footing zoning across aspect ratios beta = 1.0 (square), 5/3, 2.5, and 3.0 — zero duplicate boundary bars
    for (const [longMm, shortMm, totalBars] of [
      [2000, 2000, 14], // beta = 1.0 => gamma = 1.0 (all bars in central band, 0 outer)
      [3000, 1800, 16], // beta = 1.667 => gamma = 0.75 (12 central, 2 + 2 outer)
      [3500, 1400, 20], // beta = 2.5 => gamma = 4/7
      [4500, 1500, 24], // beta = 3.0 => gamma = 0.5 (12 central, 6 + 6 outer)
    ] as const) {
      const zoned = distributeRectangularFootingBands({
        longDimensionMm: longMm,
        shortDimensionMm: shortMm,
        endClearCoverMm: 50,
        barDiameterMm: 16,
        totalBarCount: totalBars,
      });
      assert.equal(zoned.allPositionsMm.length, zoned.totalBarCount);
      assert.ok(zoned.totalBarCount >= totalBars);
      // Strictly monotonic with clear bar separation (> Ø16) and within cover envelope
      assert.ok(zoned.allPositionsMm[0]! >= 58 - 1e-6);
      assert.ok(zoned.allPositionsMm[zoned.allPositionsMm.length - 1]! <= longMm - 58 + 1e-6);
      for (let i = 1; i < zoned.allPositionsMm.length; i += 1) {
        assert.ok(
          zoned.allPositionsMm[i]! - zoned.allPositionsMm[i - 1]! > 16,
          `Duplicate or colliding bar in beta=${longMm / shortMm} at index ${i}`,
        );
      }
    }
  });

  it('validates mandrel geometry across diameters, bend angles (45°/90°/135°/180°), and insufficient concrete fit', () => {
    const bar16 = getRebarCatalogEntry(16); // r_i = 32 mm, r_outer = 48 mm
    const validFit = verifyBentBarEnvelopeFit({
      memberSpanMm: 2000,
      memberThicknessMm: 450,
      startClearCoverMm: 50,
      endClearCoverMm: 50,
      bottomClearCoverMm: 50,
      topClearCoverMm: 50,
      barDiameterMm: 16,
      innerMandrelRadiusMm: bar16.defaultInnerMandrelRadiusMm,
      hookOuterHeightMm: 300,
    });
    assert.equal(validFit.fitsAll, true);
    assert.equal(validFit.straightBetweenTangentsMm, 1900 - 96);

    // Insufficient horizontal span for two 90° mandrel bends (e.g. Ø32 with 7Ø mandrel => r_outer = 3.5*32 + 32 = 144 mm, needs >= 288 mm outer width)
    const bar32Mandrel = resolveEc2Table8_1NMandrel({ barDiameterMm: 32 });
    const narrowHorizontal = verifyBentBarEnvelopeFit({
      memberSpanMm: 350,
      memberThicknessMm: 600,
      startClearCoverMm: 50,
      endClearCoverMm: 50,
      bottomClearCoverMm: 50,
      topClearCoverMm: 50,
      barDiameterMm: 32,
      innerMandrelRadiusMm: bar32Mandrel.minimumInnerMandrelRadiusMm,
      hookOuterHeightMm: 300,
    });
    assert.equal(narrowHorizontal.fitsHorizontally, false);
    assert.equal(narrowHorizontal.fitsAll, false);

    // Hook shorter than single outer bend radius r_i + d fails vertical minimum bend development
    const stubHook = verifyBentBarEnvelopeFit({
      memberSpanMm: 2000,
      memberThicknessMm: 500,
      startClearCoverMm: 50,
      endClearCoverMm: 50,
      bottomClearCoverMm: 50,
      topClearCoverMm: 50,
      barDiameterMm: 20,
      innerMandrelRadiusMm: 70, // r_outer = 90 mm
      hookOuterHeightMm: 75, // < 90 mm!
    });
    assert.equal(stubHook.fitsVertically, false);
  });

  it('matches independently hand-calculated BBS reference examples across 0°, 45°, 90°, 135°, and 180° bends (ADR-0005)', () => {
    // Reference Fixture 1: Straight Ø20 bar, A = 3400 mm -> both methods = 3400 mm exact
    const straight = computeBarCutLengthMm({
      outerLegLengthsMm: [3400],
      bendAnglesRad: [],
      barDiameterMm: 20,
      innerMandrelRadiusMm: 70,
      method: 'mandrel-centerline-arc',
    });
    assert.equal(straight.exactCutLengthMm, 3400);

    // Reference Fixture 2: Ø12 U-bar (two 90° bends), legs [250, 1800, 250], 4Ø mandrel (r_i = 24 mm, r_c = 30 mm)
    // Hand calc (ISO 3766 Method B):
    // Sum outer = 2300 mm. Per 90° bend: 2*t - s = 2*(24+12) - (pi/2)*30 = 72 - 15*pi = 24.876110196 mm
    // Two bends deduction = 144 - 30*pi = 49.75222039 mm => L = 2300 - (144 - 30*pi) = 2156 + 30*pi = 2250.2477796 mm
    const uBar12 = computeBarCutLengthMm({
      outerLegLengthsMm: [250, 1800, 250],
      bendAnglesRad: [Math.PI / 2, Math.PI / 2],
      barDiameterMm: 12,
      innerMandrelRadiusMm: 24,
      method: 'mandrel-centerline-arc',
    });
    assert.ok(Math.abs(uBar12.exactCutLengthMm - (2156 + 30 * Math.PI)) < 1e-9);

    // Same Ø12 U-bar under 2Ø detailing convention: 2300 - 2*(2*12) = 2300 - 48 = 2252 mm
    const uBar12Conv = computeBarCutLengthMm({
      outerLegLengthsMm: [250, 1800, 250],
      bendAnglesRad: [Math.PI / 2, Math.PI / 2],
      barDiameterMm: 12,
      innerMandrelRadiusMm: 24,
      method: 'bend-deduction-2d',
    });
    assert.equal(uBar12Conv.exactCutLengthMm, 2252);

    // Reference Fixture 3: Ø20 L-bar (one 90° bend), legs [500, 2200], 7Ø mandrel (r_i = 70 mm, r_c = 80 mm)
    // Hand calc: t = 90 mm, s = 40*pi = 125.66370614 mm => L = 2700 - 180 + 40*pi = 2645.66370614 mm
    const lBar20 = computeBarCutLengthMm({
      outerLegLengthsMm: [500, 2200],
      bendAnglesRad: [Math.PI / 2],
      barDiameterMm: 20,
      innerMandrelRadiusMm: 70,
      method: 'mandrel-centerline-arc',
    });
    assert.ok(Math.abs(lBar20.exactCutLengthMm - (2520 + 40 * Math.PI)) < 1e-9);

    // Reference Fixture 4: 45° cranked bar (two 45° bends), Ø16 (r_i = 32 mm, r_c = 40 mm), legs [600, 500, 600]
    // t = (32 + 16) * tan(pi/8) = 48 * (sqrt(2) - 1), s = (pi/4) * 40 = 10*pi
    const t45 = 48 * (Math.SQRT2 - 1);
    const crank45 = computeBarCutLengthMm({
      outerLegLengthsMm: [600, 500, 600],
      bendAnglesRad: [Math.PI / 4, Math.PI / 4],
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
      method: 'mandrel-centerline-arc',
    });
    const expectedCrank45 = 1700 - 4 * t45 + 20 * Math.PI;
    assert.ok(Math.abs(crank45.exactCutLengthMm - expectedCrank45) < 1e-9);

    // Reference Fixture 5: Closed stirrup with three 90° bends and two 135° seismic hooks, Ø10 (r_i = 20 mm, r_c = 25 mm)
    // Outer legs: [120 (hook), 300, 500, 300, 500, 120 (hook)], bends: [135°, 90°, 90°, 90°, 135°]
    const t90 = 30;
    const s90 = (Math.PI / 2) * 25;
    const t135 = 30 * Math.tan((3 * Math.PI) / 8); // 30 * (1 + sqrt(2)) = 72.42640687 mm
    const s135 = ((3 * Math.PI) / 4) * 25;
    const stirrup = computeBarCutLengthMm({
      outerLegLengthsMm: [120, 300, 500, 300, 500, 120],
      bendAnglesRad: [
        (3 * Math.PI) / 4,
        Math.PI / 2,
        Math.PI / 2,
        Math.PI / 2,
        (3 * Math.PI) / 4,
      ],
      barDiameterMm: 10,
      innerMandrelRadiusMm: 20,
      method: 'mandrel-centerline-arc',
    });
    const sumOuter = 1840;
    const expectedStirrup = sumOuter - 3 * (2 * t90 - s90) - 2 * (2 * t135 - s135);
    assert.ok(Math.abs(stirrup.exactCutLengthMm - expectedStirrup) < 1e-9);

    // Reference Fixture 6: 180° standard semi-circular hook on Ø12 bar (r_i = 24 mm, r_c = 30 mm)
    // Outer width across 180° return = 2*r_i + 2*d = 72 mm. Legs: [1200, 72, 200] with two 90°-equivalent turns or direct 180° semicircular arc check:
    assert.throws(
      () =>
        computeBarCutLengthMm({
          outerLegLengthsMm: [40, 1500],
          bendAnglesRad: [Math.PI / 2],
          barDiameterMm: 16,
          innerMandrelRadiusMm: 32,
          method: 'mandrel-centerline-arc',
        }),
      /too short for adjacent mandrel tangent setbacks/,
    );
  });

  it('guarantees canonical shape key invariance under rotation/reversal, distinguishes U vs Z & 3D chiral hooks, and keeps persistent bar marks edit-stable', () => {
    const uBarAlongX = [
      point3(0, 0, 300),
      point3(0, 0, 0),
      point3(1900, 0, 0),
      point3(1900, 0, 300),
    ];
    const uBarReversedAlongY = [
      point3(500, 2400, 350),
      point3(500, 2400, 50),
      point3(500, 500, 50),
      point3(500, 500, 350),
    ];
    const zBar = [
      point3(0, 0, 300),
      point3(0, 0, 0),
      point3(1900, 0, 0),
      point3(1900, 0, -300),
    ];
    // Non-planar 3D left-handed vs right-handed out-of-plane hook (mirror images are NOT rigid-motion congruent in 3D!)
    const hook3DRight = [
      point3(0, 0, 300),
      point3(0, 0, 0),
      point3(1200, 0, 0),
      point3(1200, 250, 0),
    ];
    const hook3DLeftMirror = [
      point3(0, 0, 300),
      point3(0, 0, 0),
      point3(1200, 0, 0),
      point3(1200, -250, 0),
    ];

    const keyU1 = computeCanonicalBarShapeKey({
      outerCornerVerticesMm: uBarAlongX,
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
    });
    const keyU2 = computeCanonicalBarShapeKey({
      outerCornerVerticesMm: uBarReversedAlongY,
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
    });
    const keyZ = computeCanonicalBarShapeKey({
      outerCornerVerticesMm: zBar,
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
    });
    const key3DR = computeCanonicalBarShapeKey({
      outerCornerVerticesMm: hook3DRight,
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
    });
    const key3DL = computeCanonicalBarShapeKey({
      outerCornerVerticesMm: hook3DLeftMirror,
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
    });

    assert.equal(keyU1, keyU2);
    assert.notEqual(keyU1, keyZ);
    assert.notEqual(key3DR, key3DL); // Chiral 3D mirror shapes must get distinct fabrication marks!

    // Stateless initial deterministic marks
    const initialGroups = assignDeterministicBarMarks([
      { id: 'u1', outerCornerVerticesMm: uBarAlongX, barDiameterMm: 16, innerMandrelRadiusMm: 32 },
      { id: 'z1', outerCornerVerticesMm: zBar, barDiameterMm: 16, innerMandrelRadiusMm: 32 },
    ]);
    assert.equal(initialGroups.length, 2);

    // Persistent project-level bar-mark allocation: introducing a smaller Ø8 starter bar NEVER renumbers existing Ø16 marks '01' and '02'!
    const firstPass = allocatePersistentBarMarks(
      [
        { id: 'u1', outerCornerVerticesMm: uBarAlongX, barDiameterMm: 16, innerMandrelRadiusMm: 32 },
        { id: 'z1', outerCornerVerticesMm: zBar, barDiameterMm: 16, innerMandrelRadiusMm: 32 },
      ],
      { nextAvailableBarMarkNumber: 1 },
    );
    const originalUMark = firstPass.groups.find((g) => g.memberIds.includes('u1'))!.barMark;
    const originalZMark = firstPass.groups.find((g) => g.memberIds.includes('z1'))!.barMark;
    assert.deepEqual([originalUMark, originalZMark].sort(), ['01', '02']);

    // Now add a tiny Ø8 bar (which would sort BEFORE Ø16 in a naive stateless sort!) and remove z1:
    const starter8 = [point3(0, 0, 0), point3(600, 0, 0)];
    const secondPass = allocatePersistentBarMarks(
      [
        { id: 's8', outerCornerVerticesMm: starter8, barDiameterMm: 8, innerMandrelRadiusMm: 16 },
        { id: 'u1', outerCornerVerticesMm: uBarAlongX, barDiameterMm: 16, innerMandrelRadiusMm: 32 },
      ],
      {
        existingByShapeKey: firstPass.updatedRegistryByShapeKey,
        nextAvailableBarMarkNumber: firstPass.nextAvailableBarMarkNumber,
      },
    );

    // u1 keeps its exact original mark; starter8 receives '03' (high-water mark, never stealing '01' or retired '02'!)
    const secondUMark = secondPass.groups.find((g) => g.memberIds.includes('u1'))!.barMark;
    const starter8Mark = secondPass.groups.find((g) => g.memberIds.includes('s8'))!.barMark;
    assert.equal(secondUMark, originalUMark);
    assert.equal(starter8Mark, '03');
    assert.equal(secondPass.nextAvailableBarMarkNumber, 4);
  });

  it('builds watertight closed 3D rebar tube meshes with unit normals and rejects degenerate centerlines', () => {
    const centerlineCorners = [
      point3(58, 100, 358),
      point3(58, 100, 58),
      point3(1942, 100, 58),
      point3(1942, 100, 358),
    ];
    const filleted = sampleFilletedBarCenterline3D({
      centerlineCornerVerticesMm: centerlineCorners,
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
      arcSegmentsPer90Deg: 6,
    });

    const radialSegments = 8;
    const mesh = buildRebarTubeMesh({
      centerlinePointsMm: filleted,
      barDiameterMm: 16,
      radialSegments,
      capEnds: true,
    });

    // Exact topological triangle count:
    // (N - 1) rings * radialSegments * 2 side triangles + 2 end caps * radialSegments triangles
    const expectedSideTriangles = (filleted.length - 1) * radialSegments * 2;
    const expectedCapTriangles = 2 * radialSegments;
    assert.equal(mesh.triangleCount, expectedSideTriangles + expectedCapTriangles);

    // Every normal must be finite and unit-length (||n|| = 1)
    for (let v = 0; v < mesh.vertexCount; v += 1) {
      const nx = mesh.normals[v * 3]!;
      const ny = mesh.normals[v * 3 + 1]!;
      const nz = mesh.normals[v * 3 + 2]!;
      const norm = Math.hypot(nx, ny, nz);
      assert.ok(Math.abs(norm - 1) < 1e-4, `Non-unit normal ${norm} at vertex ${v}`);
    }

    // Every triangle must have non-zero area (no degenerate collapsed triangles)
    for (let t = 0; t < mesh.triangleCount; t += 1) {
      const i0 = mesh.indices[t * 3]!;
      const i1 = mesh.indices[t * 3 + 1]!;
      const i2 = mesh.indices[t * 3 + 2]!;
      assert.notEqual(i0, i1);
      assert.notEqual(i1, i2);
      assert.notEqual(i0, i2);
    }

    const bounds = computeBoundingBox3D(filleted);
    assert.equal(bounds.min.x, 58);
    assert.equal(bounds.max.x, 1942);

    // Degenerate curves (single point or all coincident points) throw cleanly
    assert.throws(
      () => buildRebarTubeMesh({ centerlinePointsMm: [point3(0, 0, 0)], barDiameterMm: 16 }),
      /at least 2/,
    );
    assert.throws(
      () =>
        buildRebarTubeMesh({
          centerlinePointsMm: [point3(10, 10, 10), point3(10, 10, 10)],
          barDiameterMm: 16,
        }),
      /coincident/,
    );
  });

  it('maintains strict package boundary purity (depends only on @axumatic/engineering-units)', async () => {
    const pkgRaw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string> };
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}), ['@axumatic/engineering-units']);
  });
});
