import type * as vscode from 'vscode';
import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import type { DefinitionFinder } from '../../game/objects/definitionFields';
import type { SageIniIndex } from './sageIniIndex';
import type { ParseCache } from './workspaceText';

const blocksByDocument = new WeakMap<SageDocument, Map<number, SageBlock>>();

const findBlockAt = (parsed: SageDocument, line: number): SageBlock | undefined => {
  let blocks = blocksByDocument.get(parsed);

  if (!blocks) {
    blocks = new Map();
    for (const block of parsed.blocks) {
      if (!blocks.has(block.startLine)) {
        blocks.set(block.startLine, block);
      }
    }
    blocksByDocument.set(parsed, blocks);
  }
  return blocks.get(line);
};

export const createDefinitionFinder =
  (index: Pick<SageIniIndex, 'findDefinitions'>, parses: Pick<ParseCache, 'get'>, from: vscode.Uri): DefinitionFinder =>
  async (namespace, name) => {
    const [definition] = index.findDefinitions(namespace, name, from);
    const parsed = definition && (await parses.get(definition.uri));
    const block = parsed && findBlockAt(parsed, definition.line);

    return parsed && block ? { parsed, block } : undefined;
  };
