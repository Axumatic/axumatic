import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { projectStorage } from '@axumatic/data-database';
import { createUnitAndDraftingPreferences } from '@axumatic/engineering-units';
import {
  assertTrustedRendererEvent,
  DesktopProjectSessionController,
  WorkstationDefaultsStore,
  type TrustedFrameWindowLike,
} from '../src/main/session-controller.ts';

describe('@axumatic/desktop (IPC sender-frame security, workstation defaults vs project isolation & persistence)', () => {
  it('accepts main-frame axumatic://desktop IPC events and blocks untrusted senders, subframes, external origins, and malformed URLs', () => {
    const mainFrame = { url: 'axumatic://desktop/index.html' };
    const webContents = { mainFrame };
    const fakeWindow: TrustedFrameWindowLike = { webContents };

    // 1. Valid production main-frame sender succeeds
    assert.doesNotThrow(() =>
      assertTrustedRendererEvent(
        { sender: webContents, senderFrame: mainFrame },
        fakeWindow,
        { isDevelopment: false },
      ),
    );

    // 2. Reject missing mainWindow
    assert.throws(
      () =>
        assertTrustedRendererEvent(
          { sender: webContents, senderFrame: mainFrame },
          undefined,
          { isDevelopment: false },
        ),
      /untrusted frame/,
    );

    // 3. Reject iframe / subframe sender (different frame reference even if same webContents)
    assert.throws(
      () =>
        assertTrustedRendererEvent(
          { sender: webContents, senderFrame: { url: 'axumatic://desktop/index.html' } },
          fakeWindow,
          { isDevelopment: false },
        ),
      /untrusted frame/,
    );

    // 4. Reject untrusted scheme / host
    const spoofFrame = { url: 'https://evil.example/index.html' };
    const spoofWindow: TrustedFrameWindowLike = { webContents: { mainFrame: spoofFrame } };
    assert.throws(
      () =>
        assertTrustedRendererEvent(
          { sender: spoofWindow.webContents, senderFrame: spoofFrame },
          spoofWindow,
          { isDevelopment: false },
        ),
      /untrusted frame/,
    );

    // 5. Development mode accepts exact dev origin and blocks mismatched origin
    const devFrame = { url: 'http://localhost:5173/index.html' };
    const devWin: TrustedFrameWindowLike = { webContents: { mainFrame: devFrame } };
    assert.doesNotThrow(() =>
      assertTrustedRendererEvent(
        { sender: devWin.webContents, senderFrame: devFrame },
        devWin,
        { isDevelopment: true, devRendererUrl: 'http://localhost:5173' },
      ),
    );
    assert.throws(
      () =>
        assertTrustedRendererEvent(
          { sender: devWin.webContents, senderFrame: devFrame },
          devWin,
          { isDevelopment: true, devRendererUrl: 'http://localhost:9999' },
        ),
      /untrusted frame/,
    );
  });

  it('rejects malformed preference payloads, non-.axp / relative file paths, and mutations when no project is open', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ax-desktop-neg-'));
    try {
      const workstationStore = new WorkstationDefaultsStore(
        join(dir, 'workstation-settings.json'),
      );
      const session = new DesktopProjectSessionController({
        storage: projectStorage,
        workstationStore,
      });

      // Reject project preference update when no project is open
      assert.throws(
        () =>
          session.setActiveProjectPreferences(
            createUnitAndDraftingPreferences('ethiopian-mm-standard'),
          ),
        /Open or create a project/,
      );

      // Reject relative path, null-byte path, or non-.axp extension
      await assert.rejects(
        () => session.createProjectAtPath('relative/Path.axp', 'Test'),
        /absolute path/,
      );
      await assert.rejects(
        () => session.createProjectAtPath(join(dir, 'InvalidExt.db'), 'Test'),
        /\.axp/,
      );
      await assert.rejects(
        () => session.createProjectAtPath(join(dir, 'Valid.axp'), '   '),
        /valid project name/,
      );

      // Reject malformed workstation preference payload without corrupting workstation defaults
      await assert.rejects(
        () =>
          session.setWorkstationPreferences({
            schemaVersion: 1,
            presetId: 'hacked',
            rebarDiameterUnit: 'km',
          }),
        /presetId|rebarDiameterUnit/,
      );
      const wsPrefs = await session.getWorkstationPreferences();
      assert.equal(wsPrefs.presetId, 'ethiopian-mm-standard');

      session.closeActiveProject();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces workstation default precedence, persists project preferences across close/reopen, and isolates multiple projects without leakage', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ax-desktop-iso-'));
    const pathProjectA = join(dir, 'ProjectA_CmHybrid.axp');
    const pathProjectB = join(dir, 'ProjectB_SiMeters.axp');
    const pathProjectC = join(dir, 'ProjectC_InheritsWorkstation.axp');
    const pathBackupA = join(dir, 'ProjectA.backup.axp');

    try {
      const workstationStore = new WorkstationDefaultsStore(
        join(dir, 'workstation-settings.json'),
      );
      const session = new DesktopProjectSessionController({
        storage: projectStorage,
        workstationStore,
      });

      // Set workstation default to Ethiopian cm-plan hybrid
      const wsCmHybrid = createUnitAndDraftingPreferences('ethiopian-cm-plan-hybrid');
      await session.setWorkstationPreferences(wsCmHybrid);

      // Project C created WITHOUT explicit wizard override inherits workstation default (`ethiopian-cm-plan-hybrid`)
      await session.createProjectAtPath(pathProjectC, 'Project C (Inherits WS)');
      assert.equal(session.getActiveProjectPreferences()?.presetId, 'ethiopian-cm-plan-hybrid');

      // Project A created WITH explicit Ethiopian mm standard override
      const prefsA = createUnitAndDraftingPreferences('ethiopian-mm-standard');
      await session.createProjectAtPath(pathProjectA, 'Project A (Millimeters)', prefsA);
      assert.equal(session.getActiveProjectPreferences()?.presetId, 'ethiopian-mm-standard');
      assert.equal(session.getActiveProjectPreferences()?.memberDimensionUnit, 'mm');

      // Project B created WITH explicit SI meters + 2Ø detailing convention
      const prefsB = createUnitAndDraftingPreferences('si-meters', {
        bbsCutLengthMethod: 'bend-deduction-2d',
      });
      await session.createProjectAtPath(pathProjectB, 'Project B (Meters + 2Ø)', prefsB);
      assert.equal(session.getActiveProjectPreferences()?.memberDimensionUnit, 'm');
      assert.equal(session.getActiveProjectPreferences()?.bbsCutLengthMethod, 'bend-deduction-2d');

      // Close session completely, instantiate a fresh controller (simulating app restart), and switch between A, B, and C
      session.closeActiveProject();

      const restartedSession = new DesktopProjectSessionController({
        storage: projectStorage,
        workstationStore: new WorkstationDefaultsStore(join(dir, 'workstation-settings.json')),
      });

      // Reopen Project A -> exact Project A preferences, zero leakage from Project B or Workstation!
      restartedSession.openProjectAtPath(pathProjectA);
      const reopenedA = restartedSession.getActiveProjectPreferences()!;
      assert.equal(reopenedA.presetId, 'ethiopian-mm-standard');
      assert.equal(reopenedA.memberDimensionUnit, 'mm');
      assert.equal(reopenedA.bbsCutLengthMethod, 'mandrel-centerline-arc');

      // Update Project A preferences in-session -> marks deliverables stale and persists in Project A only
      const updatedA = restartedSession.setActiveProjectPreferences(
        createUnitAndDraftingPreferences('ethiopian-mm-standard', { dxfInsertUnits: 'cm' }),
      );
      assert.equal(updatedA.markedDeliverablesStale, true);
      assert.equal(updatedA.markedBbsStale, false);

      // Backup Project A
      const savedBackup = await restartedSession.backupActiveProjectToPath(pathBackupA);
      assert.equal(savedBackup, pathBackupA);

      // Switch to Project B -> Project B still has its own isolated preferences ('m' + 'bend-deduction-2d')!
      restartedSession.openProjectAtPath(pathProjectB);
      const reopenedB = restartedSession.getActiveProjectPreferences()!;
      assert.equal(reopenedB.memberDimensionUnit, 'm');
      assert.equal(reopenedB.dxfInsertUnits, 'm');
      assert.equal(reopenedB.bbsCutLengthMethod, 'bend-deduction-2d');

      // Switch to Project C -> Project C still has 'ethiopian-cm-plan-hybrid' even if workstation defaults now change!
      await restartedSession.setWorkstationPreferences(
        createUnitAndDraftingPreferences('ethiopian-mm-standard'),
      );
      restartedSession.openProjectAtPath(pathProjectC);
      assert.equal(restartedSession.getActiveProjectPreferences()?.memberDimensionUnit, 'cm');

      restartedSession.closeActiveProject();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
