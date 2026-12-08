import type { ObjectConcept } from '../../game/objects/objectConcepts';
import { OBJECT_CONCEPTS, findBlockConcept, findFieldConcept, findModuleConcept } from '../../game/objects/objectConcepts';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import { canAddContent, listAddableFields } from '../../game/objects/objectGraph';
import { MODULE_SLOTS } from '../../game/objects/objectBlocks';
import { describeDefinitionKind, isCommonDefinitionKind } from '../../game/objects/definitionKinds';
import { NAMESPACE_FAMILIES, getNamespaceFamily } from './namespaceStyle';
import type { NamespaceFamily } from './namespaceStyle';

export interface PaletteBlock {
  slot: string;
  type: string;
  concept?: ObjectConcept;
}

const hasOwnBody = (graph: Pick<ObjectGraph, 'nodes'>): boolean =>
  graph.nodes.some((node) => node.kind === 'module' && node.keyword.toLowerCase() === 'body');

export const listPaletteBlocks = (
  graph: Pick<ObjectGraph, 'nodes' | 'moduleTypes'>,
  concept?: ObjectConcept,
): PaletteBlock[] => {
  const order = OBJECT_CONCEPTS.map((each) => each.concept);
  const rank = (block: PaletteBlock) => (block.concept ? order.indexOf(block.concept) : order.length);
  const isBodyWritten = hasOwnBody(graph);

  return Object.entries(graph.moduleTypes)
    .filter(([slot]) => !(isBodyWritten && slot.toLowerCase() === 'body'))
    .flatMap(([slot, types]) => types.map((type) => ({ slot, type, concept: findModuleConcept(type) })))
    .filter((block) => !concept || block.concept === concept)
    .sort((a, b) => rank(a) - rank(b));
};

export interface PaletteField {
  keyword: string;
  isBlock: boolean;
}

export const listPaletteFields = (
  graph: Pick<ObjectGraph, 'nodes' | 'addableFields'>,
  concept: ObjectConcept,
): PaletteField[] => {
  const object = graph.nodes[0];
  const slots = MODULE_SLOTS.map((slot) => slot.toLowerCase());

  if (!object || !canAddContent(graph, object)) {
    return [];
  }
  return [
    ...object.addableBlocks
      .filter((keyword) => !slots.includes(keyword.toLowerCase()) && findBlockConcept(keyword) === concept)
      .map((keyword) => ({ keyword, isBlock: true })),
    ...listAddableFields(graph, object)
      .filter((keyword) => findFieldConcept(keyword) === concept)
      .map((keyword) => ({ keyword, isBlock: false })),
  ];
};

export interface PaletteDefinition {
  keyword: string;
  family: NamespaceFamily;
  description: string;
}

export const listPaletteDefinitions = (kinds: readonly string[]): PaletteDefinition[] =>
  kinds
    .map((keyword) => ({ keyword, family: getNamespaceFamily(keyword), description: describeDefinitionKind(keyword) }))
    .sort(
      (a, b) =>
        NAMESPACE_FAMILIES.indexOf(a.family) - NAMESPACE_FAMILIES.indexOf(b.family) ||
        Number(isCommonDefinitionKind(b.keyword)) - Number(isCommonDefinitionKind(a.keyword)) ||
        a.keyword.localeCompare(b.keyword),
    );
