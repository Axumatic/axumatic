import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { createUnitAndDraftingPreferences } from '@axumatic/engineering-units';
import {
  MANDATORY_NON_CERTIFICATION_NOTICE,
  assertNonEmptyLabel,
  assertValidRulePackId,
  assertValidUuid,
  validateCreateProjectIpcPayload,
  validateOpenProjectPathIpcPayload,
  type ProjectId,
} from '../src/index.ts';

describe('@axumatic/platform-contracts (Step 2 shared contracts & IPC validators)', () => {
  it('enforces mandatory non-certification notice and validates UUIDs, labels, rule-pack IDs, and untrusted IPC payloads', () => {
    assert.match(MANDATORY_NON_CERTIFICATION_NOTICE, /does not perform structural analysis/);

    const validId = assertValidUuid<ProjectId>(
      '550e8400-e29b-41d4-a716-446655440000',
      'projectId',
    );
    assert.equal(validId, '550e8400-e29b-41d4-a716-446655440000');
    assert.throws(() => assertValidUuid('not-a-uuid', 'projectId'), /canonical UUID/);
    assert.throws(() => assertValidUuid(12345, 'projectId'), /canonical UUID/);

    assert.equal(assertNonEmptyLabel('  Footing F-01  ', 'mark'), 'Footing F-01');
    assert.throws(() => assertNonEmptyLabel('   ', 'mark'), /cannot be empty/);
    assert.throws(() => assertNonEmptyLabel('x'.repeat(200), 'mark', 64), /cannot exceed/);
    assert.throws(() => assertNonEmptyLabel('bad\u0000label', 'mark'), /NUL bytes/);

    assert.equal(
      assertValidRulePackId('et-ces149-2015-iso3766-2003'),
      'et-ces149-2015-iso3766-2003',
    );
    assert.throws(() => assertValidRulePackId('bad spaces!'), /alphanumeric\/slug/);

    const fallback = createUnitAndDraftingPreferences('ethiopian-mm-standard');
    const ipcCreate = validateCreateProjectIpcPayload('  Bole Tower  ', undefined, fallback);
    assert.equal(ipcCreate.projectName, 'Bole Tower');
    assert.equal(ipcCreate.preferences.presetId, 'ethiopian-mm-standard');

    assert.throws(
      () => validateCreateProjectIpcPayload('', undefined, fallback),
      /cannot be empty/,
    );

    assert.equal(validateOpenProjectPathIpcPayload('/tmp/BoleTower.axp'), '/tmp/BoleTower.axp');
    assert.throws(() => validateOpenProjectPathIpcPayload('/tmp/BoleTower.sqlite'), /\.axp/);
    assert.throws(() => validateOpenProjectPathIpcPayload('/tmp/evil\u0000.axp'), /Invalid/);
  });

  it('maintains strict package boundary purity (depends only on @axumatic/engineering-units)', async () => {
    const pkgRaw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string> };
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}), ['@axumatic/engineering-units']);
  });
});
