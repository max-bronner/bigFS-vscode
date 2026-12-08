import type { GraphDelta } from '../../game/objects/graphDelta';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import type { SchemaFieldDescription } from '../../game/objects/objectBlocks';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import type { Point } from '../../game/objects/objectGraphLayout';
import type { CopyMode } from '../../game/objects/planDefinitionCopy';
import type { UpgradeRecipeAnswers } from '../../game/objects/planUpgradeRecipe';

export interface GraphLayoutState {
  positions: Record<string, Point>;
  collapsed: Record<string, boolean>;
  extended: Record<string, boolean>;
  sections: Record<string, boolean>;
  expanded: string[];
  pinned?: string[];
}

export interface GraphOwnership {
  canWrite: boolean;
  mod?: string;
  ownPath?: string;
  reason?: string;
}

export type ObjectGraphMessage =
  | {
      kind: 'graph';
      revision: number;
      layoutKey: string;
      graph: ObjectGraph;
      layout: GraphLayoutState;
      facts: OverviewFacts;
      ownership: GraphOwnership;
    }
  | {
      kind: 'graphDelta';
      revision: number;
      base: number;
      layoutKey: string;
      delta: GraphDelta;
      facts?: OverviewFacts;
      ownership: GraphOwnership;
    }
  | { kind: 'missing'; name: string }
  | {
      kind: 'names';
      namespaces: string;
      names: string[];
      marks: Record<string, string>;
    }
  | { kind: 'notice'; text: string }
  | {
      kind: 'applied';
      text: string;
      where?: string;
      uri: string;
      line: number;
      node?: string;
    }
  | { kind: 'uses'; node: string; count: number }
  | { kind: 'fields'; context: string; fields: SchemaFieldDescription[] }
  | { kind: 'definitionKinds'; kinds: string[] }
  | { kind: 'definitionText'; namespace: string; name: string; lines: string[]; path: string }
  | { kind: 'references'; node: string; places: { path: string; line: number; title: string; isReadOnly: boolean }[] };

export type FromObjectGraphPage =
  | { kind: 'ready' }
  | { kind: 'edit'; revision: number; action: ObjectGraphAction }
  | { kind: 'macro'; revision: number; name: string; value: string; shownValue: string }
  | { kind: 'copy'; revision: number; node: string; mode: CopyMode; port?: string; name?: string }
  | { kind: 'copy'; revision: number; source: { namespace: string; name: string }; mode: 'copy'; port?: string; name?: string }
  | { kind: 'own'; revision: number; node: string; whole?: boolean }
  | { kind: 'writeTarget'; target?: { kind: 'folder' | 'archive'; fsPath: string } | null }
  | { kind: 'create'; revision: number; keyword: string; name?: string; port?: string }
  | { kind: 'definitionText'; namespace: string; name: string }
  | { kind: 'pin'; layoutKey: string; pinned: string[] }
  | { kind: 'recipe'; revision: number; recipe: 'ability'; name?: string; effect?: 'boost' }
  | ({ kind: 'recipe'; revision: number; recipe: 'upgrade' } & UpgradeRecipeAnswers)
  | { kind: 'uses'; node: string }
  | { kind: 'reveal'; node: string; line?: number; beside?: boolean }
  | { kind: 'showEffective' }
  | { kind: 'preview'; candidates: string[] }
  | { kind: 'names'; namespaces: string[] }
  | { kind: 'fields'; context: string }
  | { kind: 'expand'; layoutKey: string; expanded: string[] }
  | { kind: 'layout'; layoutKey: string; layout: GraphLayoutState }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'popOut' }
  | { kind: 'definitionKinds' }
  | { kind: 'clipboardCopy'; node: string; section?: string }
  | { kind: 'paste'; revision: number; target?: string; section?: string; text?: string; name?: string }
  | { kind: 'duplicate'; revision: number; node: string; section?: string; name?: string }
  | { kind: 'references'; node: string }
  | { kind: 'delete'; revision: number; node: string }
  | { kind: 'rename'; revision: number; node: string; name?: string; leaveBroken?: boolean }
  | { kind: 'moveModule'; revision: number; node: string; to: string; mode: 'move' | 'copy' }
  | { kind: 'childModule'; revision: number; node: string; section: string; mode: 'replace' | 'remove' }
  | { kind: 'follow'; node: string; line?: number };
