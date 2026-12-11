/**
 * Project Explorer tree model (Screen 04 — Main Workspace sidebar design).
 *
 * Pure, presentation-free logic so the sidebar structure is unit-testable and
 * future structural element types (columns, beams, slabs, stairs — the user's
 * planned roadmap) slot in through the ELEMENT_TYPE registry without any tree
 * redesign (PR-008: only types with a shipping module are shown as working).
 */

export interface ElementTypeDescriptor {
  /** Registry key — matches `moduleId`/`elementType` of the structural envelope. */
  readonly key: string;
  /** Tree folder label exactly as the design shows it (plural). */
  readonly folderLabel: string;
  /** Design tree icon name (`tree-footing`, `tree-column`, …). */
  readonly icon: string;
  /**
   * Availability guard (PR-008): hidden until the element type ships a real
   * module. Flip to `true` when the beam/column/… modules land.
   */
  readonly available: boolean;
  /** Node descriptor for one element, e.g. `[Isolated 2.4×1.8]`. */
  readonly descriptorOf: (input: Record<string, unknown>) => string;
}

function meters(valueMm: unknown): string {
  const mm = typeof valueMm === 'number' ? valueMm : 0;
  return (mm / 1000).toFixed(1);
}

/**
 * The element-type registry (Screen 04 design: "folder, footing, column, beam,
 * slab, stairs, schedule/report" tree icons). Phase 1 shows isolated footings
 * only; the remaining types are registered so future modules extend the SAME
 * design structure (folder + count badge + descriptor rows).
 */
export const ELEMENT_TYPE_REGISTRY: readonly ElementTypeDescriptor[] = Object.freeze([
  Object.freeze({
    key: 'isolated-footing',
    folderLabel: 'Footings',
    icon: 'tree-footing',
    available: true,
    descriptorOf: (input: Record<string, unknown>) =>
      `[Isolated ${meters(input['planLengthMm'])}×${meters(input['planWidthMm'])}]`,
  }),
  Object.freeze({
    key: 'column',
    folderLabel: 'Columns',
    icon: 'tree-column',
    available: false,
    descriptorOf: () => '',
  }),
  Object.freeze({
    key: 'beam',
    folderLabel: 'Beams',
    icon: 'tree-beam',
    available: false,
    descriptorOf: () => '',
  }),
  Object.freeze({
    key: 'slab',
    folderLabel: 'Slabs',
    icon: 'tree-slab',
    available: false,
    descriptorOf: () => '',
  }),
  Object.freeze({
    key: 'stairs',
    folderLabel: 'Stairs',
    icon: 'tree-stairs',
    available: false,
    descriptorOf: () => '',
  }),
]);

export interface TreeElementInput {
  readonly objectId: string;
  readonly humanMark: string;
  readonly elementType: string;
  readonly authoritativeInput: Record<string, unknown>;
  /** Aggregate freshness of the element's artifact slots. */
  readonly freshness: 'none' | 'current' | 'stale';
  /** Total reinforcement mass from CURRENT generated schedules (`kg`); `null`/absent when unavailable (ART-003). */
  readonly reinforcementSteelKg?: number | null;
}

export type ExplorerTreeNode =
  | {
      readonly kind: 'project';
      readonly id: string;
      readonly projectName: string;
      readonly children: readonly ExplorerTreeNode[];
    }
  | {
      readonly kind: 'folder';
      readonly id: string;
      readonly label: string;
      readonly icon: string;
      readonly count: number;
      readonly badge?: string;
      readonly children: readonly ExplorerTreeNode[];
    }
  | {
      readonly kind: 'element';
      readonly id: string;
      readonly objectId: string;
      readonly icon: string;
      readonly mark: string;
      readonly descriptor: string;
      readonly freshness: 'none' | 'current' | 'stale';
    }
  | {
      /** Design group row: `F4 – F9 [Standard] 6` — collapses many similar elements. */
      readonly kind: 'group';
      readonly id: string;
      readonly icon: string;
      readonly label: string;
      readonly count: number;
    };

export interface ExplorerTree {
  readonly root: Extract<ExplorerTreeNode, { kind: 'project' }>;
  readonly documents: Extract<ExplorerTreeNode, { kind: 'folder' }>;
}

/** Above this many elements of one type, the tail collapses into a design group row. */
export const ELEMENT_GROUP_THRESHOLD = 12;
/** Rows shown individually before the group row takes over. */
export const ELEMENT_GROUP_VISIBLE_ROWS = 8;

/**
 * Builds the sidebar tree exactly as Screen 04 structures it:
 * `Project (name) → Structures → <type folder>[count] → elements`, plus the
 * `Drawings & Reports` documents folder (PR-008: project context, isolated
 * footings and documents only).
 */
export function buildExplorerTree(params: {
  readonly projectName: string;
  readonly elements: readonly TreeElementInput[];
}): ExplorerTree {
  const typeFolders: ExplorerTreeNode[] = [];
  for (const descriptor of ELEMENT_TYPE_REGISTRY) {
    if (!descriptor.available) continue; // PR-008: future modules are never presented as working tools.
    const ofType = params.elements.filter((element) => element.elementType === descriptor.key);
    const rows: ExplorerTreeNode[] = ofType
      .slice(0, ELEMENT_GROUP_VISIBLE_ROWS)
      .map((element) =>
        Object.freeze({
          kind: 'element' as const,
          id: `element:${element.objectId}`,
          objectId: element.objectId,
          icon: descriptor.icon,
          mark: element.humanMark,
          descriptor: descriptor.descriptorOf(element.authoritativeInput),
          freshness: element.freshness,
        }),
      );
    if (ofType.length > ELEMENT_GROUP_VISIBLE_ROWS + 1) {
      const tail = ofType.slice(ELEMENT_GROUP_VISIBLE_ROWS);
      const first = tail[0]!;
      const last = tail[tail.length - 1]!;
      rows.push(
        Object.freeze({
          kind: 'group' as const,
          id: `group:${descriptor.key}:${first.objectId}`,
          icon: descriptor.icon,
          label: `${first.humanMark} – ${last.humanMark} [Standard]`,
          count: tail.length,
        }),
      );
    } else {
      for (const element of ofType.slice(ELEMENT_GROUP_VISIBLE_ROWS)) {
        rows.push(
          Object.freeze({
            kind: 'element' as const,
            id: `element:${element.objectId}`,
            objectId: element.objectId,
            icon: descriptor.icon,
            mark: element.humanMark,
            descriptor: descriptor.descriptorOf(element.authoritativeInput),
            freshness: element.freshness,
          }),
        );
      }
    }
    typeFolders.push(
      Object.freeze({
        kind: 'folder' as const,
        id: `folder:${descriptor.key}`,
        label: descriptor.folderLabel,
        icon: descriptor.icon,
        count: ofType.length,
        children: Object.freeze(rows),
      }),
    );
  }

  const scheduleCount = params.elements.filter((element) => element.freshness !== 'none').length;
  return Object.freeze({
    root: Object.freeze({
      kind: 'project' as const,
      id: 'project-root',
      projectName: params.projectName,
      children: Object.freeze([
        Object.freeze({
          kind: 'folder' as const,
          id: 'folder:structures',
          label: 'Structures',
          icon: 'tree-folder',
          count: params.elements.length,
          children: Object.freeze(typeFolders),
        }),
        Object.freeze({
          kind: 'folder' as const,
          id: 'folder:documents',
          label: 'Drawings & Reports',
          icon: 'tree-folder',
          count: scheduleCount,
          children: Object.freeze([
            Object.freeze({
              kind: 'folder' as const,
              id: 'folder:schedules',
              label: 'Schedules (Rebar BBS)',
              icon: 'tree-document',
              count: scheduleCount,
              children: Object.freeze([]),
            }),
          ]),
        }),
      ]),
    }),
    documents: Object.freeze({
      kind: 'folder' as const,
      id: 'folder:documents',
      label: 'Drawings & Reports',
      icon: 'tree-folder',
      count: scheduleCount,
      children: Object.freeze([]),
    }),
  });
}

export interface ModelSummary {
  readonly memberCount: number;
  /** Total concrete volume in `m³` (footing pad + column pedestal from authoritative input). */
  readonly concreteVolumeM3: number;
  /** Total reinforcement steel in `kg`, or `null` when schedules are not generated yet. */
  readonly reinforcementSteelKg: number | null;
}

/**
 * MODEL SUMMARY card aggregation — real values only: concrete volume from the
 * authoritative input geometry, steel mass only from generated (current)
 * schedules so stale output is never summarized as fact (ART-003).
 */
export function computeModelSummary(elements: readonly TreeElementInput[]): ModelSummary {
  let concreteVolumeMm3 = 0;
  let steelKg = 0;
  let anySteel = false;
  for (const element of elements) {
    const input = element.authoritativeInput;
    const length = typeof input['planLengthMm'] === 'number' ? input['planLengthMm'] : 0;
    const width = typeof input['planWidthMm'] === 'number' ? input['planWidthMm'] : 0;
    const thickness = typeof input['thicknessMm'] === 'number' ? input['thicknessMm'] : 0;
    const column = (input['column'] ?? {}) as Record<string, unknown>;
    const colL = typeof column['lengthMm'] === 'number' ? column['lengthMm'] : 0;
    const colW = typeof column['widthMm'] === 'number' ? column['widthMm'] : 0;
    const pedestal = typeof column['pedestalHeightMm'] === 'number' ? column['pedestalHeightMm'] : 0;
    concreteVolumeMm3 += length * width * thickness + colL * colW * pedestal;

    const generatedSteel = element.reinforcementSteelKg;
    if (typeof generatedSteel === 'number') {
      anySteel = true;
      steelKg += generatedSteel;
    }
  }
  return Object.freeze({
    memberCount: elements.length,
    concreteVolumeM3: Number((concreteVolumeMm3 / 1_000_000_000).toFixed(2)),
    reinforcementSteelKg: anySteel ? Number(steelKg.toFixed(1)) : null,
  });
}
