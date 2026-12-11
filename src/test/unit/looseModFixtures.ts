import type { Uri } from 'vscode';
import { buildGameTree } from '../../game/install/gameView';
import type { GameFile } from '../../game/install/gameView';
import type { AgentToolContext } from '../../services/agentTools/agentTool';
import type { AssetToolServices } from '../../services/agentTools/createAssetToolServices';
import type { GameFileRef } from '../../services/archives/gameViewModel';
import type { SageDefinition } from '../../services/ini/sageIniTables';
import { createFixtureContext, makeUri, mod, written } from './agentToolFixtures';

const modUri = (gamePath: string): Uri => makeUri('file', `${mod.baseUri.path}/${gamePath}`);

const listDefinitions = (gamePath: string, text: string): SageDefinition[] =>
  text.split('\n').flatMap((line, at) => {
    const match = /^(\w+)\s+(\S+)\s*$/.exec(line);

    return match ? [{ keyword: match[1], name: match[2], uri: modUri(gamePath), line: at, endLine: text.split('\n').indexOf('End', at) } as SageDefinition] : [];
  });

export const createLooseModContext = (files: Record<string, Uint8Array | string>, assets: Partial<AssetToolServices> = {}): AgentToolContext => {
  const base = createFixtureContext({ assets });

  for (const [gamePath, content] of Object.entries(files)) {
    written.set(modUri(gamePath).toString(), typeof content === 'string' ? Buffer.from(content, 'latin1') : content);
  }

  const definitions = Object.entries(files).flatMap(([gamePath, content]) => (typeof content === 'string' && /\.ini$/.test(gamePath) ? listDefinitions(gamePath, content) : []));
  const index = Object.create(base.index, {
    findDefinitions: {
      value: (keyword: string, name: string) =>
        definitions.filter((each) => each.keyword.toLowerCase() === keyword.toLowerCase() && each.name.toLowerCase() === name.toLowerCase()),
    },
    findDefinitionsInAnyNamespace: { value: (name: string) => definitions.filter((each) => each.name.toLowerCase() === name.toLowerCase()) },
    isNeverLoaded: { value: () => false },
    findReplacement: { value: () => undefined },
  });
  const loose = Object.keys(files).map((gamePath): GameFile<GameFileRef> => ({ entryPath: gamePath, ref: { kind: 'loose', uri: modUri(gamePath) }, origin: 'MyMod (loose)' }));

  return {
    ...base,
    index,
    getGameRoot: async () => buildGameTree(loose),
    readGameFile: async (ref) => written.get((ref as { uri: Uri }).uri.toString()),
    readText: async (uri) => Buffer.from(written.get(uri.toString()) ?? []).toString('latin1'),
  };
};

