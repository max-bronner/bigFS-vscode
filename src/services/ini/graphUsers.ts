import type * as vscode from 'vscode';
import { pickGraphUsers } from '../../game/objects/graphRoots';
import type { GraphUserCandidate } from '../../game/objects/graphRoots';
import type { GraphPlace, ResolvedDefinition } from '../../game/objects/objectGraph';
import type { SageBlock } from '../../formats/ini/sageIniParser';
import type { SageIniIndex } from './sageIniIndex';
import type { ParsedFile } from './workspaceText';

const findBlockAt = (blocks: readonly SageBlock[], line: number): SageBlock | undefined => {
  let low = 0;
  let high = blocks.length - 1;

  while (low <= high) {
    const middle = (low + high) >> 1;
    const block = blocks[middle];

    if (line < block.startLine) {
      high = middle - 1;
    } else if (line > block.endLine) {
      low = middle + 1;
    } else {
      return block;
    }
  }
  return undefined;
};

export const findGraphUsers = async (
  index: Pick<SageIniIndex, 'findDefinitions' | 'findReferences'>,
  root: { keyword: string; name: string },
  from: vscode.Uri,
  readFile: (uri: vscode.Uri) => Promise<ParsedFile | undefined>,
  describePlace: (uri: vscode.Uri, line: number) => GraphPlace,
): Promise<{ users: ResolvedDefinition[]; more: number }> => {
  const references = index.findReferences(root.keyword, root.name, from);
  const files = new Map<string, ParsedFile | undefined>();
  const candidates: (GraphUserCandidate & { file: ParsedFile; at: vscode.Uri })[] = [];

  for (const reference of references) {
    const key = reference.uri.toString();

    if (!files.has(key)) {
      files.set(key, await readFile(reference.uri));
    }

    const file = files.get(key);
    const block = file && findBlockAt(file.parsed.blocks, reference.line);
    const [name] = block?.name?.split(/\s+/) ?? [];

    if (!file || !block || !name) {
      continue;
    }

    const [used] = index.findDefinitions(block.keyword, name, from);

    if (used?.uri.toString() === key && used.line === block.startLine) {
      candidates.push({ keyword: block.keyword, name, uri: key, line: block.startLine, file, at: reference.uri });
    }
  }

  const { users, more } = pickGraphUsers(root, candidates);

  return {
    users: users.map((each) => ({
      name: each.name,
      keyword: each.keyword,
      place: describePlace(each.at, each.line),
      ...each.file,
    })),
    more,
  };
};
