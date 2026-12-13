import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { projectStorage } from '@axumatic/data-database';
import { point3 } from '@axumatic/engineering-geometry';
import { createUnitAndDraftingPreferences } from '@axumatic/engineering-units';
import type { LevelId, TaskId } from '@axumatic/platform-contracts';
import { ProjectDomainRepository } from '../src/index.ts';

describe('@axumatic/data-repositories (Step 2 SQLite domain persistence, staleness, persistent marks & rollback)', () => {
  it('hydrates legacy metadata-only .axp projects into ax_projects + ax_buildings cleanly while preserving stored preferences', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ax-repo-mig-'));
    const filePath = join(dir, 'LegacyMetadataOnly.axp');
    try {
      const created = await projectStorage.create(filePath);
      const customPrefs = createUnitAndDraftingPreferences('ethiopian-cm-plan-hybrid');
      created.transaction((tx) => {
        tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
          'project_name',
          'Legacy Bole Office',
        ]);
        tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
          'unit_and_drafting_preferences',
          JSON.stringify(customPrefs),
        ]);
      });
      created.close();

      const opened = projectStorage.open(filePath);
      assert.equal(opened.schemaVersion, 2);

      const repo = new ProjectDomainRepository(opened);
      const hydrated = repo.ensureProjectHydrated();
      assert.equal(hydrated.name, 'Legacy Bole Office');
      assert.equal(hydrated.preferences.presetId, 'ethiopian-cm-plan-hybrid');
      assert.equal(hydrated.preferences.memberDimensionUnit, 'cm');
      assert.ok(repo.getPrimaryBuilding());
      opened.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('persists levels, grids, structural objects, explicit relationships, persistent bar marks, and immutable artifact revisions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ax-repo-domain-'));
    const filePath = join(dir, 'KazanchisFooting.axp');
    try {
      const db = await projectStorage.create(filePath);
      const repo = new ProjectDomainRepository(db);
      const { building } = repo.initializeProject({
        name: 'Kazanchis G+10',
        preferences: createUnitAndDraftingPreferences('ethiopian-mm-standard'),
      });

      const foundLevel = repo.createReferenceLevel({
        buildingId: building.buildingId,
        name: 'Foundation Level',
        elevationMm: -2200,
        sortOrder: -1,
      });
      const gridA = repo.createGridAxis({
        buildingId: building.buildingId,
        label: 'A',
        family: 'X-line',
        startPointMm: { x: 0, y: 0 },
        endPointMm: { x: 0, y: 18_000 },
      });

      const footing = repo.createStructuralObject({
        buildingId: building.buildingId,
        elementType: 'isolated-footing',
        moduleId: 'rc-isolated-footing',
        moduleSchemaVersion: 1,
        humanMark: 'F-01',
        authoritativeInput: { widthMm: 2200, lengthMm: 2200, thicknessMm: 500, clearCoverMm: 50 },
      });

      // Explicit relationship succeeds for real level & grid, fails for non-existent target
      const relLevel = repo.createExplicitRelationship({
        kind: 'located-at-level',
        sourceObjectId: footing.objectId,
        targetEntityId: foundLevel.levelId,
        targetEntityKind: 'level',
        confirmedByEngineer: true,
      });
      assert.equal(relLevel.targetEntityId, foundLevel.levelId);

      repo.createExplicitRelationship({
        kind: 'aligned-to-grid-intersection',
        sourceObjectId: footing.objectId,
        targetEntityId: gridA.gridAxisId,
        targetEntityKind: 'grid-axis',
        confirmedByEngineer: true,
      });
      assert.equal(repo.listRelationshipsForObject(footing.objectId).length, 2);

      assert.throws(
        () =>
          repo.createExplicitRelationship({
            kind: 'located-at-level',
            sourceObjectId: footing.objectId,
            targetEntityId: randomUUID() as LevelId,
            targetEntityKind: 'level',
            confirmedByEngineer: true,
          }),
        /does not exist/,
      );

      // Persistent bar-mark ledger across edits: existing mark '01' never renumbers when smaller Ø10 bar is added
      const pass1 = repo.reconcileAndPersistObjectBarMarks({
        ownerObjectId: footing.objectId,
        candidates: [
          {
            id: 'main-x',
            barGroupRole: 'bottom-x',
            steelGradeId: 'B500BWR',
            barDiameterMm: 16,
            innerMandrelRadiusMm: 32,
            outerCornerVerticesMm: [point3(50, 100, 58), point3(2150, 100, 58)],
          },
        ],
      });
      assert.equal(pass1.activeMarksByCandidateId.get('main-x'), '01');

      const pass2 = repo.reconcileAndPersistObjectBarMarks({
        ownerObjectId: footing.objectId,
        candidates: [
          {
            id: 'top-shrinkage',
            barGroupRole: 'top-x',
            steelGradeId: 'B500BWR',
            barDiameterMm: 10,
            innerMandrelRadiusMm: 20,
            outerCornerVerticesMm: [point3(50, 100, 445), point3(2150, 100, 445)],
          },
          {
            id: 'main-x',
            barGroupRole: 'bottom-x',
            steelGradeId: 'B500BWR',
            barDiameterMm: 16,
            innerMandrelRadiusMm: 32,
            outerCornerVerticesMm: [point3(50, 100, 58), point3(2150, 100, 58)],
          },
        ],
      });
      assert.equal(pass2.activeMarksByCandidateId.get('main-x'), '01');
      assert.equal(pass2.activeMarksByCandidateId.get('top-shrinkage'), '02');

      // Publish 3D scene (preference-independent) + 2D drawing + BBS schedule
      const pub1 = repo.publishElementArtifactSet({
        objectId: footing.objectId,
        expectedObjectRevision: footing.authoritativeRevision,
        expectedCanonicalInputFingerprint: footing.canonicalInputFingerprint,
        moduleId: 'rc-isolated-footing',
        moduleVersion: '0.1.0',
        engineBuild: 'step2-test',
        taskId: randomUUID() as TaskId,
        drafts: [
          {
            kind: 'scene-3d',
            title: 'F-01 3D Rebar Cage',
            mediaType: 'application/json',
            payloadJson: '{"bars":28}',
            dependsOnDeliverablePreferences: false,
            dependsOnBbsPreferences: false,
          },
          {
            kind: 'drawing-2d',
            title: 'F-01 Plan & Section',
            mediaType: 'application/dxf',
            payloadJson: '{"dxf":"rev1"}',
            dependsOnDeliverablePreferences: true,
            dependsOnBbsPreferences: false,
          },
          {
            kind: 'bar-bending-schedule',
            title: 'F-01 Bar Bending Schedule',
            mediaType: 'application/json',
            payloadJson: '{"rows":2}',
            dependsOnDeliverablePreferences: true,
            dependsOnBbsPreferences: true,
          },
        ],
      });
      assert.equal(pub1.slots.length, 3);

      // Mark drawing reviewed for drafting
      const drawingSlotId = pub1.slots.find((s) => s.kind === 'drawing-2d')!.artifactId;
      const sceneSlotId = pub1.slots.find((s) => s.kind === 'scene-3d')!.artifactId;
      repo.setArtifactReviewState(drawingSlotId, 'reviewed-for-drafting');

      // Change ONLY display unit (mm -> cm): drawing & BBS become 'stale', while 3D scene stays 'current'!
      const prefOutcome = repo.updateUnitAndDraftingPreferences(
        createUnitAndDraftingPreferences('ethiopian-mm-standard', { memberDimensionUnit: 'cm' }),
      );
      assert.equal(prefOutcome.deliverableFingerprintChanged, true);
      assert.equal(prefOutcome.bbsCalculationFingerprintChanged, false);
      assert.equal(prefOutcome.invalidatedArtifactIds.includes(drawingSlotId), true);
      assert.equal(prefOutcome.invalidatedArtifactIds.includes(sceneSlotId), false);

      const slotsAfterDisplayChange = repo.listArtifactSlotsForObject(footing.objectId);
      assert.equal(
        slotsAfterDisplayChange.find((s) => s.kind === 'scene-3d')!.freshnessState,
        'current',
      );
      assert.equal(
        slotsAfterDisplayChange.find((s) => s.kind === 'drawing-2d')!.freshnessState,
        'stale',
      );

      // Renaming humanMark ('F-01' -> 'F-01A') preserves UUID and explicit relationships (`ENG-003`)
      const renamed = repo.renameStructuralObjectMark(footing.objectId, 'F-01A');
      assert.equal(renamed.objectId, footing.objectId);
      assert.equal(renamed.humanMark, 'F-01A');
      assert.equal(repo.listRelationshipsForObject(footing.objectId).length, 2);

      // Editing authoritative input bumps revision, marks ALL slots stale, and rejects stale worker publication (`ART-005`)
      const edited = repo.updateStructuralObjectInput({
        objectId: footing.objectId,
        authoritativeInput: { widthMm: 2400, lengthMm: 2400, thicknessMm: 550, clearCoverMm: 50 },
      });
      assert.equal(edited.authoritativeRevision, 2);

      assert.throws(
        () =>
          repo.publishElementArtifactSet({
            objectId: footing.objectId,
            expectedObjectRevision: 1, // Stale revision!
            expectedCanonicalInputFingerprint: footing.canonicalInputFingerprint,
            moduleId: 'rc-isolated-footing',
            moduleVersion: '0.1.0',
            engineBuild: 'step2-test',
            taskId: randomUUID() as TaskId,
            drafts: [
              {
                kind: 'drawing-2d',
                title: 'Outdated worker output',
                mediaType: 'application/dxf',
                payloadJson: '{"dxf":"outdated"}',
                dependsOnDeliverablePreferences: true,
                dependsOnBbsPreferences: false,
              },
            ],
          }),
        /Stale task snapshot rejected/,
      );

      // Publish fresh revision 2 -> resets reviewState to 'draft-unreviewed' while keeping revision 1 in history!
      repo.publishElementArtifactSet({
        objectId: footing.objectId,
        expectedObjectRevision: edited.authoritativeRevision,
        expectedCanonicalInputFingerprint: edited.canonicalInputFingerprint,
        moduleId: 'rc-isolated-footing',
        moduleVersion: '0.1.0',
        engineBuild: 'step2-test',
        taskId: randomUUID() as TaskId,
        drafts: [
          {
            kind: 'drawing-2d',
            title: 'F-01A Plan & Section Rev 2',
            mediaType: 'application/dxf',
            payloadJson: '{"dxf":"rev2"}',
            dependsOnDeliverablePreferences: true,
            dependsOnBbsPreferences: false,
          },
        ],
      });
      const history = repo.listArtifactRevisions(drawingSlotId);
      assert.equal(history.length, 2);
      const updatedDrawingSlot = repo
        .listArtifactSlotsForObject(footing.objectId)
        .find((s) => s.kind === 'drawing-2d')!;
      assert.equal(updatedDrawingSlot.freshnessState, 'current');
      assert.equal(updatedDrawingSlot.reviewState, 'draft-unreviewed');

      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rolls back preference updates and artifact staleness mutations atomically when a DB write fails mid-transaction', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ax-repo-rollback-'));
    const filePath = join(dir, 'RollbackCheck.axp');
    try {
      const db = await projectStorage.create(filePath);
      const repo = new ProjectDomainRepository(db);
      const { project, building } = repo.initializeProject({
        name: 'Rollback Verification Project',
        preferences: createUnitAndDraftingPreferences('ethiopian-mm-standard'),
      });
      const obj = repo.createStructuralObject({
        buildingId: building.buildingId,
        elementType: 'isolated-footing',
        moduleId: 'rc-isolated-footing',
        moduleSchemaVersion: 1,
        humanMark: 'F-RB',
        authoritativeInput: { widthMm: 1800 },
      });
      repo.publishElementArtifactSet({
        objectId: obj.objectId,
        expectedObjectRevision: 1,
        expectedCanonicalInputFingerprint: obj.canonicalInputFingerprint,
        moduleId: 'rc-isolated-footing',
        moduleVersion: '0.1.0',
        engineBuild: 'step2-test',
        taskId: randomUUID() as TaskId,
        drafts: [
          {
            kind: 'drawing-2d',
            title: 'F-RB Sheet',
            mediaType: 'application/dxf',
            payloadJson: '{"ok":true}',
            dependsOnDeliverablePreferences: true,
            dependsOnBbsPreferences: false,
          },
        ],
      });

      // Simulate mid-transaction SQLite failure AFTER ax_projects and ax_artifact_slots were mutated
      assert.throws(
        () =>
          repo.updateUnitAndDraftingPreferences(
            createUnitAndDraftingPreferences('si-meters'),
            {
              beforeCommitHook: () => {
                throw new Error('Simulated disk/SQLite write failure before commit');
              },
            },
          ),
        /Simulated disk\/SQLite write failure/,
      );

      // Verify FULL atomic rollback: project preferences, revision ID, and artifact freshness are completely unchanged!
      const afterRollback = repo.getProject()!;
      assert.equal(afterRollback.preferences.presetId, 'ethiopian-mm-standard');
      assert.equal(afterRollback.preferences.memberDimensionUnit, 'mm');
      assert.equal(afterRollback.currentProjectRevisionId, project.currentProjectRevisionId);

      const slots = repo.listArtifactSlotsForObject(obj.objectId);
      assert.equal(slots[0]!.freshnessState, 'current');

      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('round-trips lightweight project metadata key/value records (deliverable exports)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ax-repo-meta-'));
    const filePath = join(dir, 'Metadata.axp');
    try {
      const db = await projectStorage.create(filePath);
      const repo = new ProjectDomainRepository(db);
      repo.ensureProjectHydrated();

      assert.equal(repo.readProjectMetadata('deliverable-exports'), null);
      repo.writeProjectMetadata('deliverable-exports', '[{"id":"a"}]');
      assert.equal(repo.readProjectMetadata('deliverable-exports'), '[{"id":"a"}]');
      repo.writeProjectMetadata('deliverable-exports', '[{"id":"a"},{"id":"b"}]');
      assert.equal(repo.readProjectMetadata('deliverable-exports'), '[{"id":"a"},{"id":"b"}]');

      db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
