import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { projectStorage } from '@axumatic/data-database';
import {
  AXUMATIC_ENGINEERING_LIMITATION_NOTICE,
  DXF_EXPERIMENTAL_NOTICE,
} from '@axumatic/exchange-dxf';
import { DesktopProjectSessionController, WorkstationDefaultsStore } from '../src/main/session-controller.ts';
import {
  bbsMethodLabel,
  createDeliverableExportRecord,
  isExportOutdated,
  rulePackLabel,
  REVIEW_STATUS_DRAFT,
} from '../src/main/deliverables.ts';

const VALID_FOOTING_INPUT = {
  footingMark: 'F1',
  description: 'Isolated pad footing under grid A/1',
  planLengthMm: 2400,
  planWidthMm: 1800,
  thicknessMm: 400,
  topLevelMm: -150,
  bottomLevelMm: -550,
  orientationDeg: 0,
  column: {
    lengthMm: 400,
    widthMm: 400,
    positionXmm: 0,
    positionYmm: 0,
    pedestalHeightMm: 300,
  },
  concreteGradeId: 'C25',
  steelGradeId: 'B500BWR',
  reinforcement: {
    coverBottomMm: 50,
    coverTopMm: 50,
    coverSideMm: 50,
    bottomMatLowerDirection: 'alongLength',
    bottomMat: {
      alongLength: { barDiameterMm: 16, spacingMm: 150 },
      alongWidth: { barDiameterMm: 12, spacingMm: 150 },
    },
  },
  innerMandrelDiameterMm: 64,
} as const;

async function createSession(): Promise<{
  dir: string;
  session: DesktopProjectSessionController;
  projectPath: string;
}> {
  const dir = await mkdtemp(join(tmpdir(), 'ax-desktop-deliverables-'));
  const session = new DesktopProjectSessionController({
    storage: projectStorage,
    workstationStore: new WorkstationDefaultsStore(join(dir, 'workstation.json')),
    workerEntryUrl: new URL('../src/main/module-worker.ts', import.meta.url),
  });
  const projectPath = join(dir, 'Deliverables.axp');
  await session.createProjectAtPath(projectPath, 'Bole Office Building');
  return { dir, session, projectPath };
}

describe('@axumatic/desktop deliverable exports (DXF, FILE-005 naming + provenance + lifecycle)', () => {
  it('maps detailing rule packs and BBS cut-length methods to human labels', () => {
    assert.equal(
      bbsMethodLabel('mandrel-centerline-arc'),
      'ISO 3766 Method B — Exact Centerline Arc',
    );
    assert.equal(bbsMethodLabel('bend-deduction-2d'), 'Detailing Convention — 2Ø Deduction (90°)');
    assert.equal(bbsMethodLabel('future-method'), 'future-method');
    assert.equal(
      rulePackLabel({ rulePackId: 'ces-149-2015', rulePackVersion: '1.0.0' }),
      'CES 149:2015 RulePack @1.0.0',
    );
    assert.equal(
      rulePackLabel({ rulePackId: 'custom-pack', rulePackVersion: '2.1' }),
      'custom-pack @2.1',
    );
  });

  it('marks an export outdated exactly when the element inputs changed again (FILE-005)', () => {
    const record = createDeliverableExportRecord({
      kind: 'dxf',
      fileName: 'F1-plan-rev1.dxf',
      filePath: '/tmp/F1-plan-rev1.dxf',
      elementObjectId: '00000000-0000-4000-8000-000000000000',
      provenance: {
        projectName: 'Bole Office Building',
        elementMark: 'F1',
        sourceObjectRevision: 1,
        inputFingerprint: 'a'.repeat(64),
        rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
        engineBuild: 'axumatic-desktop@0.1.0',
        generatedAtIso: '2026-12-10T12:00:00.000Z',
        reviewStatus: REVIEW_STATUS_DRAFT,
      },
    });
    assert.equal(record.kind, 'dxf');
    assert.equal(record.sourceObjectRevision, 1);
    assert.equal(record.inputFingerprint, 'a'.repeat(64));
    assert.equal(isExportOutdated(record, 'a'.repeat(64)), false);
    assert.equal(isExportOutdated(record, 'b'.repeat(64)), true);
    assert.equal(isExportOutdated(record, null), true);
  });

  it('composes the DXF deliverable with FILE-005 name and full provenance embedded', async () => {
    const { dir, session } = await createSession();
    try {
      const element = session.modeling.createFooting(structuredClone(VALID_FOOTING_INPUT) as Record<string, any>);
      const outcome = await session.modeling.generate(element.objectId);
      assert.equal(outcome.status, 'completed', outcome.errorMessage ?? '');

      const prepared = session.prepareFootingDxfExport(element.objectId);
      // FILE-005: revision-stamped name from the source object revision.
      assert.equal(prepared.fileName, 'F1-plan-rev1.dxf');
      assert.equal(prepared.provenance.projectName, 'Bole Office Building');
      assert.equal(prepared.provenance.elementMark, 'F1');
      assert.equal(prepared.provenance.sourceObjectRevision, 1);
      assert.equal(prepared.provenance.reviewStatus, REVIEW_STATUS_DRAFT);
      assert.equal(prepared.provenance.engineBuild, 'axumatic-desktop@0.1.0');
      assert.match(prepared.provenance.inputFingerprint, /^[0-9a-f]{64}$/);
      assert.match(prepared.provenance.generatedAtIso, /^\d{4}-\d{2}-\d{2}T/);

      const text = prepared.dxfText;
      // nasjidwg escapes non-ASCII as \U+XXXX and writes Ø as the %%c control code.
      const decoded = text
        .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/%%c/gi, 'Ø');
      assert.ok(decoded.includes(`PROJECT: ${prepared.provenance.projectName}`), 'title block project');
      assert.ok(decoded.includes('ISOLATED FOOTING F1'), 'title block title');
      assert.ok(/REV 1\s+SCALE 1:25\s+SHEET 1\/1/.test(decoded), 'title block revision/scale/sheet');
      assert.ok(decoded.includes(`STATUS: ${REVIEW_STATUS_DRAFT}`), 'title block status');
      assert.ok(
        decoded.includes(`DATE: ${prepared.provenance.generatedAtIso.slice(0, 10)}`),
        'title block issue date',
      );
      assert.ok(decoded.includes(`BUILD: ${prepared.provenance.engineBuild}`), 'title block build stamp');
      assert.ok(text.includes('S-TITL-BLCK') && text.includes('S-REBR-MAIN'), 'structural layers');
      assert.ok(text.includes('$INSUNITS'), 'insert units header');
      assert.ok(decoded.includes('Axumatic does not perform structural analysis'), 'limitation notice embedded');
      assert.ok(decoded.includes('EXPERIMENTAL DXF EXPORT'), 'experimental notice embedded');
      assert.ok(decoded.includes('CUT-LENGTH METHOD: ISO 3766 Method B'), 'BBS note');
      assert.ok(
        decoded.includes(`RULE PACK: ${prepared.provenance.rulePackLabel}`),
        'rule pack note',
      );
      assert.ok(
        decoded.includes(
          `SOURCE OBJECT REVISION: 1 - INPUT FINGERPRINT ${prepared.provenance.inputFingerprint}`,
        ),
        'fingerprint note',
      );
      assert.ok(decoded.includes('DO NOT SCALE DRAWING'), 'plot discipline note');
      assert.ok(Array.isArray(prepared.auditFindings), 'audited output');
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses to export before artifacts are generated', async () => {
    const { dir, session } = await createSession();
    try {
      const element = session.modeling.createFooting(structuredClone(VALID_FOOTING_INPUT) as Record<string, any>);
      assert.throws(
        () => session.prepareFootingDxfExport(element.objectId),
        /Generate artifacts before exporting/,
      );
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('tracks export lifecycle across input changes and project reopen', async () => {
    const { dir, session, projectPath } = await createSession();
    try {
      const element = session.modeling.createFooting(structuredClone(VALID_FOOTING_INPUT) as Record<string, any>);
      const outcome = await session.modeling.generate(element.objectId);
      assert.equal(outcome.status, 'completed', outcome.errorMessage ?? '');

      const prepared = session.prepareFootingDxfExport(element.objectId);
      const record = session.newDeliverableExportRecord(
        prepared,
        element.objectId,
        join(dir, prepared.fileName),
        'dxf',
      );
      session.registerDeliverableExport(record);

      let records = session.listDeliverableExports();
      assert.equal(records.length, 1);
      assert.equal(records[0]!.fileName, 'F1-plan-rev1.dxf');
      assert.equal(session.isDeliverableExportOutdated(records[0]!), false, 'current right after export');

      // Inputs change again: the exported revision no longer represents current inputs.
      const edited = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      edited['planLengthMm'] = 2600;
      session.modeling.updateElementInput(element.objectId, edited);
      records = session.listDeliverableExports();
      assert.equal(session.isDeliverableExportOutdated(records[0]!), true, 'outdated after edit');

      // Records persist in the project file and survive reopen.
      session.closeActiveProject();
      session.openProjectAtPath(projectPath);
      const reopened = session.listDeliverableExports();
      assert.equal(reopened.length, 1);
      assert.equal(reopened[0]!.id, record.id);
      assert.equal(reopened[0]!.filePath, record.filePath);
      assert.equal(session.isDeliverableExportOutdated(reopened[0]!), true);

      // The next export is revision-stamped with the NEW input revision.
      const outcome2 = await session.modeling.generate(element.objectId);
      assert.equal(outcome2.status, 'completed', outcome2.errorMessage ?? '');
      const prepared2 = session.prepareFootingDxfExport(element.objectId);
      assert.equal(prepared2.fileName, 'F1-plan-rev2.dxf');
      assert.notEqual(
        session.listDeliverableExports()[0]!.inputFingerprint,
        prepared2.provenance.inputFingerprint,
      );
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('composes the PDF deliverable with FILE-005 name, full provenance and tracked lifecycle', async () => {
    const { dir, session } = await createSession();
    try {
      const element = session.modeling.createFooting(
        structuredClone(VALID_FOOTING_INPUT) as Record<string, any>,
      );
      const outcome = await session.modeling.generate(element.objectId);
      assert.equal(outcome.status, 'completed', outcome.errorMessage ?? '');

      const prepared = await session.prepareFootingPdfExport(element.objectId);
      assert.equal(prepared.fileName, 'F1-plan-rev1.pdf');
      assert.equal(String.fromCharCode(...prepared.pdfBytes.subarray(0, 5)), '%PDF-');
      assert.equal(prepared.provenance.elementMark, 'F1');
      assert.equal(prepared.provenance.sourceObjectRevision, 1);
      assert.equal(prepared.provenance.reviewStatus, REVIEW_STATUS_DRAFT);
      assert.match(prepared.provenance.rulePackLabel, /@\d+\.\d+\.\d+$/);

      const record = session.newDeliverableExportRecord(
        prepared,
        element.objectId,
        join(dir, prepared.fileName),
        'pdf',
      );
      assert.equal(record.kind, 'pdf');
      session.registerDeliverableExport(record);

      // DXF and PDF records coexist in one lifecycle list.
      const preparedDxf = session.prepareFootingDxfExport(element.objectId);
      const dxfRecord = session.newDeliverableExportRecord(
        preparedDxf,
        element.objectId,
        join(dir, preparedDxf.fileName),
        'dxf',
      );
      session.registerDeliverableExport(dxfRecord);

      let records = session.listDeliverableExports();
      assert.equal(records.length, 2);
      assert.deepEqual(
        records.map((entry) => entry.kind).sort(),
        ['dxf', 'pdf'],
      );
      assert.ok(records.every((entry) => !session.isDeliverableExportOutdated(entry)));

      // Inputs change: both exports are outdated exactly like any deliverable (FILE-005).
      const edited = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      edited['planLengthMm'] = 2600;
      session.modeling.updateElementInput(element.objectId, edited);
      records = session.listDeliverableExports();
      assert.ok(records.every((entry) => session.isDeliverableExportOutdated(entry)), 'outdated after edit');
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('composes the Excel schedules workbook with FILE-005 name, provenance and tracked lifecycle', async () => {
    const { dir, session } = await createSession();
    try {
      const element = session.modeling.createFooting(
        structuredClone(VALID_FOOTING_INPUT) as Record<string, any>,
      );
      const outcome = await session.modeling.generate(element.objectId);
      assert.equal(outcome.status, 'completed', outcome.errorMessage ?? '');

      const prepared = await session.prepareFootingExcelExport(element.objectId);
      assert.equal(prepared.fileName, 'F1-reinforcement-schedules-rev1.xlsx');
      // OOXML workbooks are ZIP containers (PK magic).
      assert.equal(String.fromCharCode(...prepared.workbookBytes.subarray(0, 2)), 'PK');
      assert.equal(prepared.provenance.elementMark, 'F1');
      assert.equal(prepared.provenance.sourceObjectRevision, 1);
      assert.equal(prepared.provenance.reviewStatus, REVIEW_STATUS_DRAFT);

      const record = session.newDeliverableExportRecord(
        prepared,
        element.objectId,
        join(dir, prepared.fileName),
        'xlsx',
      );
      assert.equal(record.kind, 'xlsx');
      session.registerDeliverableExport(record);

      const records = session.listDeliverableExports();
      assert.equal(records.length, 1);
      assert.equal(
        session.isDeliverableExportOutdated(records[0]!),
        false,
        'current right after export',
      );
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
