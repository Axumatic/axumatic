/**
 * Properties-inspector input editing (pure).
 *
 * The inspector edits a deliberate subset of the authoritative module input
 * using the exact same field paths as the footing form. Editing merges the
 * draft back into the FULL stored input — every unedited section (pedestal,
 * top mat, starter bars, construction details, …) is preserved exactly
 * (ENG-002), and BOF is re-derived the same way the form derives it
 * (bottomLevelMm = topLevelMm − thicknessMm).
 */

export type MemberUnit = 'mm' | 'cm' | 'm';

export type PropertiesDraft = Record<string, string>;

type FieldKind = 'number-length' | 'number-plain' | 'select';

type EditableField = {
  readonly path: string;
  readonly kind: FieldKind;
  /**
   * End-leg companion of a shape field: applies only while the paired shape is
   * not 'straight'; the key is removed when it is (form semantics — straight
   * bars carry no leg height).
   */
  readonly legFor?: string;
  /**
   * Section guard: the field is read/written only when this path exists in the
   * stored input, so optional sections (top mat, starter bars) are never
   * fabricated (ENG-002).
   */
  readonly presentOnlyWith?: string;
  /**
   * Select fallback when the stored input predates the key: derive 'u-bar' when
   * this leg path is positive, else 'straight' (engine resolveBarShape parity).
   */
  readonly shapeFallbackFrom?: string;
  /** Select fallback when the stored input predates the key. */
  readonly defaultWhenMissing?: string;
};

/** Editable inspector fields — paths match the form field paths exactly. */
export const EDITABLE_PROPERTIES_FIELDS: readonly EditableField[] = Object.freeze([
  { path: 'planLengthMm', kind: 'number-length' },
  { path: 'planWidthMm', kind: 'number-length' },
  { path: 'thicknessMm', kind: 'number-length' },
  { path: 'concreteGradeId', kind: 'select' },
  { path: 'steelGradeId', kind: 'select' },
  { path: 'topLevelMm', kind: 'number-length' },
  { path: 'column.lengthMm', kind: 'number-length' },
  { path: 'column.widthMm', kind: 'number-length' },
  { path: 'orientationDeg', kind: 'number-plain' },
  { path: 'reinforcement.bottomMat.alongLength.barDiameterMm', kind: 'select' },
  { path: 'reinforcement.bottomMat.alongLength.spacingMm', kind: 'number-plain' },
  {
    path: 'reinforcement.bottomMat.alongLength.barShape',
    kind: 'select',
    shapeFallbackFrom: 'reinforcement.bottomMat.alongLength.hookHeightMm',
  },
  {
    path: 'reinforcement.bottomMat.alongLength.hookHeightMm',
    kind: 'number-plain',
    legFor: 'reinforcement.bottomMat.alongLength.barShape',
  },
  { path: 'reinforcement.bottomMat.alongWidth.barDiameterMm', kind: 'select' },
  { path: 'reinforcement.bottomMat.alongWidth.spacingMm', kind: 'number-plain' },
  {
    path: 'reinforcement.bottomMat.alongWidth.barShape',
    kind: 'select',
    shapeFallbackFrom: 'reinforcement.bottomMat.alongWidth.hookHeightMm',
  },
  {
    path: 'reinforcement.bottomMat.alongWidth.hookHeightMm',
    kind: 'number-plain',
    legFor: 'reinforcement.bottomMat.alongWidth.barShape',
  },
  { path: 'reinforcement.coverBottomMm', kind: 'number-plain' },
  { path: 'reinforcement.coverTopMm', kind: 'number-plain' },
  { path: 'reinforcement.coverSideMm', kind: 'number-plain' },
  { path: 'innerMandrelDiameterMm', kind: 'select' },
  {
    path: 'reinforcement.topMat.alongLength.barShape',
    kind: 'select',
    presentOnlyWith: 'reinforcement.topMat',
    shapeFallbackFrom: 'reinforcement.topMat.alongLength.hookHeightMm',
  },
  {
    path: 'reinforcement.topMat.alongLength.hookHeightMm',
    kind: 'number-plain',
    legFor: 'reinforcement.topMat.alongLength.barShape',
    presentOnlyWith: 'reinforcement.topMat',
  },
  {
    path: 'reinforcement.topMat.alongWidth.barShape',
    kind: 'select',
    presentOnlyWith: 'reinforcement.topMat',
    shapeFallbackFrom: 'reinforcement.topMat.alongWidth.hookHeightMm',
  },
  {
    path: 'reinforcement.topMat.alongWidth.hookHeightMm',
    kind: 'number-plain',
    legFor: 'reinforcement.topMat.alongWidth.barShape',
    presentOnlyWith: 'reinforcement.topMat',
  },
  {
    path: 'starterBars.shape',
    kind: 'select',
    presentOnlyWith: 'starterBars',
    defaultWhenMissing: 'straight',
  },
  {
    path: 'starterBars.bottomHookLengthMm',
    kind: 'number-plain',
    legFor: 'starterBars.shape',
    presentOnlyWith: 'starterBars',
  },
]);

export const CONCRETE_GRADE_OPTIONS: readonly string[] = Object.freeze([
  'C20', 'C25', 'C30', 'C35', 'C40',
]);
export const STEEL_GRADE_OPTIONS: readonly string[] = Object.freeze([
  'B500BWR', 'B500B', 'B400B',
]);
export const BAR_DIAMETER_OPTIONS: readonly string[] = Object.freeze([
  '10', '12', '14', '16', '20', '25',
]);
export const MANDREL_OPTIONS: readonly string[] = Object.freeze([
  '48', '56', '64', '80', '112', '140', '175',
]);

/** Mat bar-shape options — values and labels match the footing form exactly. */
export const BAR_SHAPE_OPTIONS: readonly (readonly [string, string])[] = Object.freeze([
  ['straight', 'Straight'],
  ['u-bar', 'U-bar (90° legs, both ends)'],
  ['l-bar', 'L-bar (90° leg, staggered)'],
] as const);

/** Starter-bar shape options — values and labels match the footing form exactly. */
export const STARTER_SHAPE_OPTIONS: readonly (readonly [string, string])[] = Object.freeze([
  ['straight', 'Straight'],
  ['bent-90-bottom', 'Bent 90° at bottom'],
] as const);

function readPath(target: Record<string, unknown>, path: string): unknown {
  let node: unknown = target;
  for (const key of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  let node = target;
  for (const key of keys.slice(0, -1)) {
    const next = node[key];
    if (!next || typeof next !== 'object') node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[keys[keys.length - 1]!] = value;
}

function deletePath(target: Record<string, unknown>, path: string): void {
  const keys = path.split('.');
  let node: Record<string, unknown> = target;
  for (const key of keys.slice(0, -1)) {
    const next = node[key];
    if (!next || typeof next !== 'object') return;
    node = next as Record<string, unknown>;
  }
  delete node[keys[keys.length - 1]];
}

function lengthToDisplay(mm: number, unit: MemberUnit): string {
  const converted = unit === 'm' ? mm / 1000 : unit === 'cm' ? mm / 10 : mm;
  return String(converted.toFixed(unit === 'm' ? 3 : unit === 'cm' ? 1 : 0));
}

function lengthToMm(value: number, unit: MemberUnit): number {
  return unit === 'm' ? value * 1000 : unit === 'cm' ? value * 10 : value;
}

/** Reads the editable subset of the stored input into display strings. */
export function readPropertiesDraft(
  input: Record<string, unknown>,
  memberUnit: MemberUnit,
): PropertiesDraft {
  const draft: PropertiesDraft = {};
  for (const field of EDITABLE_PROPERTIES_FIELDS) {
    if (field.presentOnlyWith && readPath(input, field.presentOnlyWith) === undefined) continue;
    const raw = readPath(input, field.path);
    if (field.kind === 'select') {
      if (typeof raw === 'string') {
        draft[field.path] = raw;
      } else if (typeof raw === 'number') {
        draft[field.path] = String(raw);
      } else if (field.shapeFallbackFrom) {
        // Stored input predates the shape key: mirror the engine resolver.
        const leg = readPath(input, field.shapeFallbackFrom);
        draft[field.path] = typeof leg === 'number' && leg > 0 ? 'u-bar' : 'straight';
      } else {
        draft[field.path] = field.defaultWhenMissing ?? '';
      }
    } else {
      const mm = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
      draft[field.path] = field.kind === 'number-length' ? lengthToDisplay(mm, memberUnit) : String(mm);
    }
  }
  return draft;
}

export type ApplyPropertiesResult =
  | { readonly ok: true; readonly input: Record<string, unknown> }
  | { readonly ok: false; readonly fieldPath: string; readonly message: string };

/**
 * Merges the draft into a clone of the FULL stored input. Unedited fields and
 * unlisted sections are preserved exactly; BOF is re-derived (§3B).
 */
export function applyPropertiesDraft(
  original: Record<string, unknown>,
  draft: PropertiesDraft,
  memberUnit: MemberUnit,
): ApplyPropertiesResult {
  const clone = structuredClone(original) as Record<string, unknown>;
  for (const field of EDITABLE_PROPERTIES_FIELDS) {
    if (field.presentOnlyWith && readPath(original, field.presentOnlyWith) === undefined) continue;
    if (field.legFor) {
      // Straight bars carry no end-leg height: drop the key exactly as the form does.
      if (readPath(clone, field.legFor) === 'straight') {
        deletePath(clone, field.path);
        continue;
      }
    }
    const text = (draft[field.path] ?? '').trim();
    if (field.kind === 'select') {
      // Preserve the stored type: numeric-backed selects (Ø, mandrel) stay numbers.
      const originalRaw = readPath(clone, field.path);
      if (typeof originalRaw === 'number') {
        const parsedSelect = Number(text);
        if (!Number.isFinite(parsedSelect)) {
          return { ok: false, fieldPath: field.path, message: 'Enter a valid number.' };
        }
        setPath(clone, field.path, parsedSelect);
      } else {
        setPath(clone, field.path, text);
      }
      continue;
    }
    const parsed = Number(text);
    if (text === '' || !Number.isFinite(parsed)) {
      return {
        ok: false,
        fieldPath: field.path,
        message: 'Enter a valid number.',
      };
    }
    const mm = field.kind === 'number-length' ? lengthToMm(parsed, memberUnit) : parsed;
    setPath(clone, field.path, Math.round(mm * 1000) / 1000);
  }
  // BOF derivation (form contract §3B) — never an editable field.
  const tof = readPath(clone, 'topLevelMm');
  const thickness = readPath(clone, 'thicknessMm');
  if (typeof tof === 'number' && typeof thickness === 'number') {
    setPath(clone, 'bottomLevelMm', Math.round((tof - thickness) * 1000) / 1000);
  }
  return { ok: true, input: clone };
}

// ---------------------------------------------------------------------------
// Shared-field helpers (form simplification). One control writes every input
// path it shares; switching between shared and per-direction presentation never
// deletes the values held for hidden fields — the draft always carries every
// path and only explicit edits change values.
// ---------------------------------------------------------------------------

export const COVER_FIELD_PATHS: readonly string[] = Object.freeze([
  'reinforcement.coverBottomMm',
  'reinforcement.coverTopMm',
  'reinforcement.coverSideMm',
]);

export const PLAN_SIZE_FIELD_PATHS: readonly string[] = Object.freeze([
  'planLengthMm',
  'planWidthMm',
]);

export type BottomBarField = 'barDiameterMm' | 'spacingMm' | 'barShape' | 'hookHeightMm';

/** Both directions' field paths for one bottom-mat bar property. */
export function bottomBarFieldPaths(field: BottomBarField): readonly string[] {
  return Object.freeze([
    `reinforcement.bottomMat.alongLength.${field}`,
    `reinforcement.bottomMat.alongWidth.${field}`,
  ]);
}

/** Returns a copy of `draft` with `value` written to every listed path; all other keys are untouched. */
export function setSharedDraftValues(
  draft: PropertiesDraft,
  paths: readonly string[],
  value: string,
): PropertiesDraft {
  const next: PropertiesDraft = { ...draft };
  for (const path of paths) next[path] = value;
  return next;
}

/** True when the two bottom-mat directions hold different diameter, spacing, shape or end-leg values. */
export function hasDifferentXYBottomRebar(draft: PropertiesDraft): boolean {
  for (const field of ['barDiameterMm', 'spacingMm', 'barShape', 'hookHeightMm'] as const) {
    const paths = bottomBarFieldPaths(field);
    if ((draft[paths[0]] ?? '') !== (draft[paths[1]] ?? '')) return true;
  }
  return false;
}

/** True when the plan holds different length and width values. */
export function hasRectangularPlan(draft: PropertiesDraft): boolean {
  return (draft['planLengthMm'] ?? '') !== (draft['planWidthMm'] ?? '');
}

/** Derived display value: bottomLevelMm = topLevelMm − thicknessMm (mm). */
export function derivedBottomLevelMm(draft: PropertiesDraft, memberUnit: MemberUnit): number | null {
  const tof = Number((draft['topLevelMm'] ?? '').trim());
  const thickness = Number((draft['thicknessMm'] ?? '').trim());
  if (!Number.isFinite(tof) || !Number.isFinite(thickness)) return null;
  return lengthToMm(tof, memberUnit) - lengthToMm(thickness, memberUnit);
}
