import type { ConfigurationScope, WorkspaceConfiguration } from 'vscode';

export type CheckMode = 'auto' | 'on' | 'off';
export type SageGameId = 'rotwk' | 'bfme2' | 'bfme1';
export type ExplorerView = 'archives' | 'game';
export type FolderGame = 'auto' | 'bfme2' | 'rotwk';

export type AgentWriteConfirmation = 'editor' | 'client';

export type AutoReveal = boolean | 'focusNoScroll';

export type ConfigurationSource = (scope?: ConfigurationScope) => Pick<
  WorkspaceConfiguration,
  'get' | 'update'
>;

export interface Setting<Value> {
  readonly key: string;
  readonly defaultValue: Value;
  get: () => Value;
  getFor: (scope: ConfigurationScope) => Value;
  update: (value: Value, target?: number | boolean) => Thenable<void>;
}

const defineSetting =
  (source: ConfigurationSource) =>
  <Value>(key: string, defaultValue: Value): Setting<Value> => ({
    key,
    defaultValue,
    get: () => source().get<Value>(key, defaultValue),
    getFor: (scope) => source(scope).get<Value>(key, defaultValue),
    update: (value, target) => source().update(key, value, target),
  });

export const createSettings = (source: ConfigurationSource) => {
  const define = defineSetting(source);

  return {
    iniGame: define<SageGameId>('bigfs.ini.game', 'rotwk'),
    iniCheckReferences: define<CheckMode>('bigfs.ini.checkReferences', 'auto'),
    iniCheckAssets: define<CheckMode>('bigfs.ini.checkAssets', 'auto'),
    iniCheckStrings: define<CheckMode>('bigfs.ini.checkStrings', 'auto'),
    iniCustomFields: define<unknown[]>('bigfs.ini.customFields', []),
    iniExtensions: define<string[]>('bigfs.ini.extensions', []),
    language: define<string>('bigfs.language', 'auto'),
    explorerView: define<ExplorerView>('bigfs.explorer.view', 'archives'),
    baseGameFolder: define<string>('bigfs.baseGameFolder', ''),
    underlyingGameFolder: define<string>('bigfs.underlyingGameFolder', ''),
    folderGame: define<FolderGame>('bigfs.folderGame', 'auto'),
    moddingGame: define<FolderGame>('bigfs.moddingGame', 'auto'),
    protectGameArchives: define<boolean>('bigfs.protectGameArchives', true),
    gameExecutable: define<string>('bigfs.game.executable', ''),
    gameArguments: define<string[]>('bigfs.game.arguments', []),
    ffmpegPath: define<string>('bigfs.ffmpegPath', ''),
    vp6KeyFrameSeconds: define<number>('bigfs.vp6.keyFrameSeconds', 2),
    agentServerEnabled: define<boolean>('bigfs.agentServer.enabled', false),
    agentServerAllowWrites: define<boolean>('bigfs.agentServer.allowWrites', false),
    agentServerConfirmWrites: define<AgentWriteConfirmation>('bigfs.agentServer.confirmWrites', 'editor'),
    agentPreviewImages: define<boolean>('bigfs.agent.previewImages', false),
    playgroundMap: define<string>('bigfs.playground.map', 'maps/map mp fords of isen ii/map mp fords of isen ii.map'),
    mapObjectLimits: define<unknown>('bigfs.map.objectLimits', {
      total: { soft: 4000, hard: 5000 },
      trees: { soft: 1000, hard: 1200 },
      shrubs: { soft: 1800, hard: 2000 },
      props: { soft: 3500, hard: 4000 },
      treeModels: { soft: 56, hard: 64 },
      shrubModels: { soft: 56, hard: 64 },
      propModels: { soft: 84, hard: 96 },
      roadSegments: { soft: 3000, hard: 4000 },
      waypoints: { soft: 16000, hard: 16000 },
      scriptLists: { soft: 20, hard: 20 },
    }),
    blenderPath: define<string>('bigfs.modelBridge.blenderPath', ''),
    modelProgramCommand: define<string>('bigfs.modelBridge.programCommand', ''),
    imageDefaultEditor: define<string>('bigfs.imageBridge.defaultEditor', ''),
    imageDdsEditFormat: define<'png' | 'tga'>('bigfs.imageBridge.ddsEditFormat', 'png'),
    imageDdsDirectEditors: define<string[]>('bigfs.imageBridge.openDdsDirectly', []),
    explorerAutoReveal: define<AutoReveal>('explorer.autoReveal', true),
  };
};
