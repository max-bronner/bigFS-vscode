import type { SageBlock, SageDocument, SageStatement } from '../../formats/ini/sageIniParser';
import { OBJECT_KEYWORDS, listDirectFields } from './objectBlocks';

export const POWER_ROOT_KEYWORDS = ['specialpower', 'commandbutton', 'upgrade'];

export const GRAPH_ROOT_KEYWORDS = [...OBJECT_KEYWORDS, ...POWER_ROOT_KEYWORDS];

export const MAX_GRAPH_USERS = 12;

export const isPowerRoot = (keyword: string): boolean => POWER_ROOT_KEYWORDS.includes(keyword.toLowerCase());

export const isGraphRoot = (keyword: string): boolean => GRAPH_ROOT_KEYWORDS.includes(keyword.toLowerCase());

export const findGraphRootBlock = (parsed: SageDocument, line: number): SageBlock | undefined =>
  parsed.blocks.find((block) => block.startLine === line && isGraphRoot(block.keyword));

export const findNamedGraphRootBlock = (
  parsed: SageDocument,
  name: string,
  nearLine: number,
): SageBlock | undefined =>
  parsed.blocks
    .filter(
      (block) => isGraphRoot(block.keyword) && block.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
    )
    .sort((a, b) => Math.abs(a.startLine - nearLine) - Math.abs(b.startLine - nearLine))[0];

export interface GraphUserCandidate {
  keyword: string;
  name: string;
  uri: string;
  line: number;
}

const rankUser = (keyword: string): number => {
  const key = keyword.toLowerCase();

  return key === 'commandbutton' ? 0 : OBJECT_KEYWORDS.includes(key) ? 1 : key === 'commandset' ? 2 : 3;
};

export const pickGraphUsers = <T extends GraphUserCandidate>(
  root: { keyword: string; name: string },
  candidates: readonly T[],
  max = MAX_GRAPH_USERS,
): { users: T[]; more: number } => {
  const seen = new Set<string>();
  const isRoot = (each: T) =>
    each.keyword.toLowerCase() === root.keyword.toLowerCase() && each.name.toLowerCase() === root.name.toLowerCase();
  const unique = candidates.filter((each) => {
    const key = `${each.uri}#${each.line}`;

    if (isRoot(each) || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  const ranked = unique
    .map((each, at) => ({ each, at, rank: rankUser(each.keyword) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ each }) => each);

  return { users: ranked.slice(0, max), more: Math.max(0, ranked.length - max) };
};

export interface NamingBlocks {
  naming: Set<SageBlock>;
  open: Set<SageBlock>;
}

export const findNamingBlocks = (
  document: SageDocument,
  block: SageBlock,
  isNaming: (statement: SageStatement) => boolean,
): NamingBlocks => {
  const found: NamingBlocks = { naming: new Set(), open: new Set() };
  const visit = (each: SageBlock, holders: readonly SageBlock[]) => {
    if (listDirectFields(document, each).some(isNaming)) {
      found.naming.add(each);
      holders.forEach((holder) => found.open.add(holder));
      found.open.add(each);
    }
    each.children.forEach((child) => visit(child, [...holders, each]));
  };

  visit(block, []);
  return found;
};
