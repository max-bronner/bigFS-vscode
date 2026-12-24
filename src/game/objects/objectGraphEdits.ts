import { stripComment } from '../../formats/ini/sageIniParser';
import { l10n } from '../../core/l10n';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import {
  BLOCK_CONTENT_ACTIONS,
  findSeenBlock,
  listBlockTree,
  planBlockContentEdit,
  planObjectBlockEdit,
  readObjectBlockAction,
} from './objectBlockEdits';
import type {
  BlockContentAction,
  ObjectBlockAction,
  ObjectSnapshot,
  PlannedObjectEdit,
} from './objectBlockEdits';
import { findGraphPort, findNodeBlock, listAddableFields, listNodeRows, listNodeSections, listWiredNames } from './objectGraph';
import type { BuiltObjectGraph, GraphNode, GraphPlace, GraphPort, ObjectGraph } from './objectGraph';

export type ObjectGraphAction =
  | { kind: 'object'; action: ObjectBlockAction }
  | { kind: 'field'; node: string; action: BlockContentAction }
  | { kind: 'rewire'; port: string; name: string; namespace: string }
  | { kind: 'unwire'; port: string };

export interface WireTarget {
  name: string;
  namespace: string;
}

const NAME_PATTERN = /^[^\s"=;#]+$/;

const refuse = (reason: string): PlannedObjectEdit => ({ kind: 'refused', reason });

const checkPort = (
  lines: string[],
  parsed: SageDocument,
  seen: ObjectSnapshot,
  port: GraphPort,
): PlannedObjectEdit | undefined => {
  const block = findSeenBlock(lines, parsed, seen);

  if (
    !block ||
    port.line < block.startLine ||
    port.line > block.endLine ||
    lines[port.line]?.slice(port.start, port.end) !== port.name
  ) {
    return { kind: 'stale' };
  }
  return port.locked === undefined ? undefined : refuse(port.locked);
};

export const planRewire = (
  lines: string[],
  parsed: SageDocument,
  seen: ObjectSnapshot,
  port: GraphPort,
  target: WireTarget,
): PlannedObjectEdit => {
  const problem = checkPort(lines, parsed, seen, port);

  if (problem) {
    return problem;
  }

  const namespace = toCanonicalNamespace(target.namespace).toLowerCase();

  if (!port.namespaces.some((each) => each.toLowerCase() === namespace)) {
    return refuse(l10n.t('{0} names a {1}, not a {2}', port.name, port.namespaces.join(l10n.t(' or ')), target.namespace));
  }
  if (!NAME_PATTERN.test(target.name) || stripComment(target.name) !== target.name) {
    return refuse(l10n.t('{0} cannot be written as a name', target.name));
  }

  const text = lines[port.line];

  return {
    kind: 'edit',
    edit: {
      line: port.line,
      remove: 1,
      insert: [text.slice(0, port.start) + target.name + text.slice(port.end)],
    },
  };
};

export const planUnwire = (
  lines: string[],
  parsed: SageDocument,
  seen: ObjectSnapshot,
  port: GraphPort,
  schema: SageIniSchema,
  resolveMacro: (name: string) => string | undefined,
): PlannedObjectEdit => {
  const problem = checkPort(lines, parsed, seen, port);

  if (problem) {
    return problem;
  }

  const statement = parsed.statements.find((each) => each.line === port.line);

  if (!statement) {
    return { kind: 'stale' };
  }
  if (statement.kind === 'block') {
    return refuse(l10n.t('{0} needs the parent it names; rewire it instead', statement.keyword.text));
  }

  const names = listWiredNames(statement, schema, resolveMacro);

  if (names.length <= 1) {
    return { kind: 'edit', edit: { line: port.line, remove: 1, insert: [] } };
  }

  const { values } = statement;
  const at = values.findIndex(
    (token) => token.start <= port.start && port.end <= token.end,
  );

  if (at < 0) {
    return { kind: 'stale' };
  }

  const text = lines[port.line];
  const [from, to] =
    at > 0
      ? [values[at - 1].end, values[at].end]
      : [values[at].start, values[at + 1].start];

  return {
    kind: 'edit',
    edit: { line: port.line, remove: 1, insert: [text.slice(0, from) + text.slice(to)] },
  };
};

export const choosePickedNamespace = (
  asked: string,
  port: GraphPort,
  isDefined: (namespace: string) => boolean,
): string | undefined => [asked, ...port.namespaces].find(isDefined);

export interface PlanningFile {
  lines: string[];
  parsed: SageDocument;
}

export interface GraphActionSources<File extends PlanningFile> {
  schema: SageIniSchema;
  open(place: GraphPlace): Promise<File | string>;
  isDefined(namespace: string, name: string): boolean;
  resolveMacro(name: string, file: File): string | undefined;
  listInheritedTags(file: File, objectLine: number): Promise<Iterable<string>>;
}

const hasName = (list: readonly string[], name: string) =>
  list.some((each) => each.toLowerCase() === name.toLowerCase());

const checkOffered = (graph: ObjectGraph, nodes: readonly GraphNode[], action: ObjectBlockAction): string | undefined => {
  if (action.kind !== 'addField' && action.kind !== 'addNestedBlock') {
    return undefined;
  }

  const block = nodes.map((node) => findNodeBlock(node, action.block)).find(Boolean);

  if (action.kind === 'addField') {
    return block && hasName(listAddableFields(graph, block), action.keyword) ? undefined : l10n.t('The schema does not offer that field here');
  }
  return block && hasName(block.addableBlocks, action.keyword) ? undefined : l10n.t('The schema does not offer that block here');
};

export const planObjectGraphAction = async <File extends PlanningFile>(
  { graph, snapshots }: BuiltObjectGraph,
  action: ObjectGraphAction,
  sources: GraphActionSources<File>,
): Promise<{ file: File; planned: PlannedObjectEdit } | string> => {
  const open = async (place: GraphPlace | undefined, gone: string) =>
    place ? sources.open(place) : gone;
  const object = graph.nodes[0];
  const objectSnapshot = snapshots[object.id];

  switch (action.kind) {
    case 'object': {
      const inner = action.action;
      const notOffered = checkOffered(
        graph,
        graph.nodes.filter((node) => node.depth === 0 && (node.kind === 'object' || node.kind === 'module')),
        inner,
      );

      if (notOffered) {
        return notOffered;
      }
      if (
        inner.kind === 'addModule' &&
        !(Object.hasOwn(graph.moduleTypes, inner.slot) && hasName(graph.moduleTypes[inner.slot], inner.moduleType))
      ) {
        return l10n.t('The schema does not offer that block here');
      }

      const file = await open(object.place, l10n.t('The object is gone'));

      if (typeof file === 'string') {
        return file;
      }

      const usedTags =
        inner.kind === 'addModule' && object.keyword.toLowerCase() !== 'object'
          ? await sources.listInheritedTags(file, objectSnapshot.startLine)
          : [];

      return { file, planned: planObjectBlockEdit(file.lines, file.parsed, objectSnapshot, inner, usedTags) };
    }
    case 'field': {
      const node = graph.nodes.find((each) => each.id === action.node && each.kind === 'definition');
      const seen = node && snapshots[node.id];

      if (!node || !seen) {
        return l10n.t('That node is not a definition of the graph');
      }

      const notOffered = checkOffered(graph, [node], action.action);

      if (notOffered) {
        return notOffered;
      }

      const file = await open(node.place, l10n.t('The definition is gone'));

      if (typeof file === 'string') {
        return file;
      }

      const block = findSeenBlock(file.lines, file.parsed, seen);

      return {
        file,
        planned: block ? planBlockContentEdit(file.lines, file.parsed, listBlockTree(block), action.action) : { kind: 'stale' },
      };
    }
    case 'rewire':
    case 'unwire': {
      const found = findGraphPort(graph, action.port);
      const seen = found && snapshots[found.node.id];

      if (!found || !seen) {
        return l10n.t('That port is not part of the graph');
      }

      const namespace =
        action.kind === 'rewire'
          ? choosePickedNamespace(action.namespace, found.port, (each) => sources.isDefined(each, action.name))
          : undefined;

      if (action.kind === 'rewire' && !namespace) {
        return l10n.t('No {0} named {1} is indexed', found.port.namespaces.join(l10n.t(' or ')), action.name);
      }

      const file = await open(found.node.place, l10n.t('The definition is gone'));

      if (typeof file === 'string') {
        return file;
      }

      const planned =
        action.kind === 'rewire'
          ? planRewire(file.lines, file.parsed, seen, found.port, { name: action.name, namespace: namespace! })
          : planUnwire(file.lines, file.parsed, seen, found.port, sources.schema, (name) =>
              sources.resolveMacro(name, file),
            );

      return { file, planned };
    }
  }
};

const OVERVIEW_FIELD_NAMES: Record<string, string> = {
  maxhealth: l10n.t('Health'),
  displayname: l10n.t('Name'),
  buildcost: l10n.t('Cost'),
  buildtime: l10n.t('Build time'),
  commandpoints: l10n.t('Command points'),
  attackrange: l10n.t('Range'),
};

export const describeGraphChange = (graph: ObjectGraph, action: ObjectGraphAction): string => {
  const nodes = action.kind === 'field' ? graph.nodes.filter((node) => node.id === action.node) : graph.nodes.filter((node) => node.depth === 0);
  const findRow = (line: number) =>
    nodes.flatMap(listNodeRows).find((row) => row.line === line && !row.isHeader);
  const findSection = (line: number) => nodes.flatMap(listNodeSections).find((section) => section.line === line);
  const findBlock = (line: number) =>
    graph.nodes.find((node) => node.kind === 'module' && (node.wrapper?.line ?? node.place?.line) === line);
  const blockName = (line: number) => {
    const block = findBlock(line);

    return block ? `${block.keyword} ${block.title === block.keyword ? '' : `${block.title} `}#${block.order}`.replace('  ', ' ') : undefined;
  };

  if (action.kind === 'rewire' || action.kind === 'unwire') {
    const found = findGraphPort(graph, action.port);
    const port = found?.port;
    const keyword = found && listNodeRows(found.node).find((row) => row.ports.includes(found.port))?.keyword;

    if (action.kind === 'rewire') {
      return port ? l10n.t('{0} is now {1}', port.name, action.name) : l10n.t('The name is now {0}', action.name);
    }
    if (!port) {
      return l10n.t('Disconnected the name');
    }
    return keyword ? l10n.t('Disconnected {0} from the {1} field', port.name, keyword) : l10n.t('Disconnected {0}', port.name);
  }

  const inner = action.action;

  switch (inner.kind) {
    case 'setField': {
      const keyword = findRow(inner.line)?.keyword;

      const name = (keyword && OVERVIEW_FIELD_NAMES[keyword.toLowerCase()]) || keyword;

      return name ? l10n.t('Changed {0} to {1}', name, inner.value) : l10n.t('Changed the field to {0}', inner.value);
    }
    case 'addField':
      return l10n.t('Added {0} = {1}', inner.keyword, inner.value);
    case 'removeField': {
      const keyword = findRow(inner.line)?.keyword;

      return keyword ? l10n.t('Removed {0}', keyword) : l10n.t('Removed the field');
    }
    case 'addNestedBlock':
      return inner.value?.trim() ? l10n.t('Added {0} {1}', inner.keyword, inner.value.trim()) : l10n.t('Added {0}', inner.keyword);
    case 'removeNestedBlock': {
      const keyword = findSection(inner.line)?.keyword;

      return keyword ? l10n.t('Removed {0}', keyword) : l10n.t('Removed the block');
    }
    case 'addModule':
      return l10n.t('Added a {0} block, {1}', inner.slot, inner.moduleType);
    case 'removeBlock': {
      const name = blockName(inner.line);

      return name ? l10n.t('Removed {0}', name) : l10n.t('Removed the block');
    }
    case 'moveBlock': {
      const name = blockName(inner.line);

      if (inner.direction === 'up') {
        return name ? l10n.t('Moved {0} earlier', name) : l10n.t('Moved the block earlier');
      }
      return name ? l10n.t('Moved {0} later', name) : l10n.t('Moved the block later');
    }
    case 'moveNestedBlock':
    case 'placeNestedBlock': {
      const keyword = findSection(inner.line)?.keyword;
      const isEarlier = inner.kind === 'moveNestedBlock' ? inner.direction === 'up' : inner.sibling < inner.line;

      if (isEarlier) {
        return keyword ? l10n.t('Moved {0} earlier', keyword) : l10n.t('Moved the block earlier');
      }
      return keyword ? l10n.t('Moved {0} later', keyword) : l10n.t('Moved the block later');
    }
  }
};

const WEAPON_USES: Record<string, string> = {
  warheadtemplatename: l10n.t('warhead'),
  projectiletemplatename: l10n.t('projectile'),
};

export const markWeaponUses = (
  names: readonly string[],
  listFields: (name: string) => readonly string[],
): Record<string, string> =>
  Object.fromEntries(
    names.flatMap((name) => {
      const use = listFields(name)
        .map((field) => WEAPON_USES[field.toLowerCase()])
        .find(Boolean);

      return use ? [[name, use]] : [];
    }),
  );


export const readObjectGraphAction = (
  value: unknown,
): ObjectGraphAction | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const message = value as Record<string, unknown>;
  const isText = (key: string) =>
    typeof message[key] === 'string' && (message[key] as string).length > 0;

  switch (message.kind) {
    case 'object': {
      const action = readObjectBlockAction(message.action);

      return action && { kind: 'object', action };
    }
    case 'field': {
      const action = readObjectBlockAction(message.action);

      return isText('node') && action && BLOCK_CONTENT_ACTIONS.includes(action.kind)
        ? { kind: 'field', node: message.node as string, action: action as BlockContentAction }
        : undefined;
    }
    case 'rewire':
      return isText('port') && isText('name') && isText('namespace')
        ? {
            kind: 'rewire',
            port: message.port as string,
            name: message.name as string,
            namespace: message.namespace as string,
          }
        : undefined;
    case 'unwire':
      return isText('port') ? { kind: 'unwire', port: message.port as string } : undefined;
  }
  return undefined;
};
