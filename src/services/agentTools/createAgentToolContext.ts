import * as path from 'path';
import { Uri, commands, workspace } from 'vscode';
import type { Memento } from 'vscode';
import { describeFileLocation } from '../archives/describeFileLocation';
import { getNodeUri } from '../archives/nodeAddress';
import { getFileNodes } from '../archives/virtualTree';
import { planModCopies, writeModCopies } from '../archives/writeModCopies';
import { createWriteTargetStore, listWriteTargets, resolveWriteTarget } from '../archives/writeTargets';
import type { Services } from '../createServices';
import { composeEffectiveObject } from '../ini/effectiveObject';
import { describeGraphPlace } from '../ini/describeGraphPlace';
import { createParseCache, readWorkspaceText } from '../ini/workspaceText';
import type { AgentToolContext, FilePlace, NewObjectAnswer } from './agentTool';
import { AGENT_GUIDES } from './guideTools';
import { createObjectToolServices } from './objectToolServices';
import { createMapToolServices } from './createMapToolServices';

const GUIDE_FOLDER = ['assets', 'agentGuides'];

const URI_PREFIX = /^[a-z][\w+.-]+:/i;

export const createAgentToolContext = (services: Services, extensionUri: Uri, workspaceState: Memento): AgentToolContext => {
  const { archives, gameView, iniIndex, iniDocuments, gameLanguage } = services;
  const targets = createWriteTargetStore(workspaceState);

  const describeFile = (uri: Uri): FilePlace => {
    const location = describeFileLocation(archives, uri);
    const resolved = archives.resolveUri(uri);
    const source = resolved ? undefined : archives.loadOrder.findSource(uri);

    return {
      container: resolved
        ? `${archives.getSources().find(({ id }) => id === resolved.archive.sourceId)?.label ?? resolved.archive.sourceId} › ${resolved.archive.pathInSource}`
        : (location?.container ?? 'outside every folder'),
      gamePath:
        resolved?.entryPath ??
        (source ? path.relative(source.baseUri.fsPath, uri.fsPath).replace(/\\/g, '/') : undefined),
      address: uri.scheme === 'file' ? uri.fsPath : uri.toString(true),
      sourceId: resolved?.archive.sourceId ?? source?.id,
    };
  };

  return {
    getSources: () => archives.getSources(),
    getStack: (from) => archives.loadOrder.getStack(from),
    index: iniIndex,
    isIndexReady: () => iniIndex.isReady,
    whenIndexReady: () => archives.whenReady().then(() => iniIndex.whenReady()),
    getSchema: () => iniDocuments.getSchema(),
    getLanguage: () => gameLanguage.current,
    readText: (uri) => readWorkspaceText(uri),
    composeEffectiveObject: (uri, line) => composeEffectiveObject(iniDocuments, iniIndex, uri, line),
    describeFile,
    parseAddress: (text) => {
      const trimmed = text.trim();

      if (URI_PREFIX.test(trimmed) && !/^[a-z]:[\\/]/i.test(trimmed)) {
        try {
          return Uri.parse(trimmed, true);
        } catch {
          return undefined;
        }
      }
      return path.isAbsolute(trimmed) ? Uri.file(trimmed) : undefined;
    },
    getGameRoot: (from) => gameView.getRoot(from),
    getRefUri: (ref) => (ref.kind === 'entry' ? getNodeUri(ref.node) : ref.uri),
    readGameFile: async (ref) =>
      ref.kind === 'entry' ? archives.getFileContent(ref.node) : workspace.fs.readFile(ref.uri),
    listArchives: (stack) =>
      stack.flatMap((source) =>
        archives.getArchivesOf(source.id).map((archive) => ({
          source,
          path: archive.pathInSource,
          listEntries: async () => {
            await archives.loadArchiveOf(archive.root);
            return getFileNodes(archive.root).map((node) => node.entryPath);
          },
        })),
      ),
    readGuide: async (topic) => {
      if (!AGENT_GUIDES.some((guide) => guide.topic === topic)) {
        return undefined;
      }

      const bytes = await workspace.fs.readFile(Uri.joinPath(extensionUri, ...GUIDE_FOLDER, `${topic}.md`));

      return new TextDecoder().decode(bytes);
    },
    listWriteTargets: () => {
      const kept = resolveWriteTarget(archives, targets.get());

      return listWriteTargets(archives, targets).flatMap((target) => {
        const place = resolveWriteTarget(archives, target);

        return place ? [{ ...target, label: place.label, source: place.source, isKept: !!kept && kept.fsPath === place.fsPath }] : [];
      });
    },
    keepWriteTarget: async (target) => {
      await targets.set(target);
    },
    planCopies: (copies, target) => planModCopies(archives, copies, target),
    writeCopies: (copies, target) => writeModCopies(archives, copies, target, async () => false),
    runNewObject: async (call) => {
      const answer = await commands.executeCommand<
        { left: string[]; files: { uri: Uri; change: 'create' | 'change' }[] } | { error: string } | undefined
      >('bigfs.newObject', { ...call, quiet: true });

      return answer as NewObjectAnswer | undefined;
    },
    objects: createObjectToolServices({
      index: iniIndex,
      locator: services.locator,
      getSchema: () => iniDocuments.getSchema(),
      createParses: () => createParseCache(iniDocuments),
      describePlace: (uri, line, thisFile) => describeGraphPlace(archives, uri, line, thisFile),
      runCommand: (command, request) => commands.executeCommand(command, request),
    }),
    maps: createMapToolServices(services),
  };
};
