import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import { checkBaseSetup, readBaseSetup, toGenerationBase, type BaseSetup } from '../../game/mapgen/baseSetup';
import { getRetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';
import { PANEL_GENERATOR } from '../../game/mapgen/panelGenerator';
import type { PanelSettings } from '../../game/mapgen/panelGenerator';
import type { SnapshotDocument, SnapshotEditEvents } from '../../platform/webview/snapshotEditor';
import { redrawSnapshotViews } from '../../platform/webview/snapshotEditor';
import type { CreateDoneMessage, CreateGeneratorMessage, CreateStateMessage, FromMapPage, MapToPage } from '../../webview/map/protocol';
import { generateInLoadOrder, readGeneratorRules, readWorldBudget, readWorldObjects, type MapGeneratorSources } from '../../services/map/generateMap';
import { getShippedGenerator, listBiomeChoices, listPresets, removePreset, storePreset } from './mapGenerator';
import { BASE_SETUP_KEY, buildBlankMap, suggestMapName } from './newMap';

const MAX_GENERATORS = 4;

type MapDocument = SnapshotDocument<MapFile>;

export interface CreateState {
  setup: BaseSetup;
  isUntitled: boolean;
  isGenerationOn: boolean;
  settings?: PanelSettings;
  built?: MapFile;
}

export interface MapCreationSources {
  state: vscode.Memento;
  events: SnapshotEditEvents<MapDocument>;
  getSources(document: MapDocument): MapGeneratorSources;
  getGeneratorKey(document: MapDocument): string;
  whenReady(): Promise<void>;
  post(document: MapDocument, message: MapToPage): void;
  readMapCacheChoice?(): boolean;
}

export interface MapCreation {
  get(document: MapDocument): CreateState;
  open(document: MapDocument, setup: BaseSetup, isGenerationOn: boolean): void;
  rebuildWhenReady(document: MapDocument): Promise<void>;
  markSaved(document: MapDocument): void;
  toStateMessage(document: MapDocument, isOpening?: boolean): CreateStateMessage;
  getShippedGenerator(): CreateGeneratorMessage;
  generate(document: MapDocument, settings: unknown): Promise<CreateDoneMessage>;
  readGenerator(document: MapDocument): Promise<CreateGeneratorMessage>;
  handle(document: MapDocument, message: FromMapPage, reply: (message: MapToPage) => void): boolean;
}

export const createMapCreation = (sources: MapCreationSources): MapCreation => {
  const states = new WeakMap<MapDocument, CreateState>();
  const latest = new WeakMap<MapDocument, number>();
  const generators = new Map<string, Promise<CreateGeneratorMessage>>();

  const get = (document: MapDocument): CreateState => {
    let state = states.get(document);

    if (!state) {
      state = { setup: readBaseSetup(sources.state.get<unknown>(BASE_SETUP_KEY)), isUntitled: false, isGenerationOn: false };
      states.set(document, state);
    }
    return state;
  };

  const toStateMessage = (document: MapDocument, isOpening?: boolean, refusal?: string): CreateStateMessage => {
    const state = get(document);

    return {
      kind: 'createState',
      isUntitled: state.isUntitled,
      setup: state.setup,
      isGenerationOn: state.isGenerationOn,
      settings: state.settings,
      isOpening,
      refusal,
      addToMapCache: sources.readMapCacheChoice?.() ?? true,
    };
  };

  const replaceMap = (document: MapDocument, label: string, map: MapFile, next: CreateState) => {
    const before = { map: document.snapshot, state: get(document) };
    const after = { map, state: { ...next, built: map } };
    const apply = (side: typeof before) => () => {
      document.snapshot = side.map;
      states.set(document, side.state);
      redrawSnapshotViews(document);
      sources.post(document, toStateMessage(document));
    };

    apply(after)();
    sources.events.fire({ document, label, undo: apply(before), redo: apply(after) });
  };

  const isEdited = (document: MapDocument) => {
    const state = get(document);

    return state.built ? state.built !== document.snapshot : !state.isUntitled;
  };

  const confirmReplace = async (document: MapDocument, message: string): Promise<boolean> =>
    !isEdited(document) ||
    (await vscode.window.showWarningMessage(message, { modal: true }, vscode.l10n.t('Replace'))) === vscode.l10n.t('Replace');

  const rebuild = async (document: MapDocument, setup: BaseSetup, reply: (message: MapToPage) => void) => {
    const ask = (latest.get(document) ?? 0) + 1;

    latest.set(document, ask);
    await sources.state.update(BASE_SETUP_KEY, setup);

    const state = get(document);
    const { refusal } = checkBaseSetup(setup);

    if (refusal || !state.isUntitled || state.isGenerationOn) {
      states.set(document, { ...state, setup });
      reply(toStateMessage(document, false, refusal));
      return;
    }
    if (!(await confirmReplace(document, vscode.l10n.t('Replace the map? Your edits since the last {0} are lost; Undo brings them back.', vscode.l10n.t('change'))))) {
      states.set(document, { ...get(document), setup });
      reply(toStateMessage(document));
      return;
    }
    try {
      await sources.whenReady();

      const bytes = await buildBlankMap(setup, sources.getSources(document));

      if (latest.get(document) === ask) {
        replaceMap(document, vscode.l10n.t('Change base setup'), parseMap(bytes), { ...get(document), setup });
      }
    } catch (error) {
      reply({ kind: 'notice', message: vscode.l10n.t('The map could not be built: {0}', describeError(error)) });
    }
  };

  const generate = async (document: MapDocument, given: unknown): Promise<CreateDoneMessage> => {
    const state = get(document);
    const base = toGenerationBase(state.setup);
    const read = PANEL_GENERATOR.readSettings({ ...(given && typeof given === 'object' ? given : {}), ...(state.isUntitled ? base : {}) });

    if ('refusal' in read) {
      return { kind: 'createDone', report: read.refusal, isGenerated: false };
    }
    if (!(await confirmReplace(document, vscode.l10n.t('Replace the whole map? Generate replaces its terrain, water, objects, scripts, players, teams and areas; Undo brings them back.')))) {
      return { kind: 'createDone', report: vscode.l10n.t('Not generated'), isGenerated: false };
    }
    try {
      const { rules } = await readGeneratorFor(document);
      const built = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Generating the map') }, async () => {
        return generateInLoadOrder(read, suggestMapName(document.snapshot), sources.getSources(document), rules);
      });

      replaceMap(document, vscode.l10n.t('Generate map'), built.map, { ...get(document), settings: read });
      return { kind: 'createDone', report: built.report, isGenerated: true };
    } catch (error) {
      return { kind: 'createDone', report: vscode.l10n.t('The map could not be generated: {0}', describeError(error)), isGenerated: false };
    }
  };

  const readGeneratorFor = async (document: MapDocument): Promise<CreateGeneratorMessage> => {
    await sources.whenReady();

    const key = sources.getGeneratorKey(document);
    const held = generators.get(key);

    if (held) {
      return held;
    }
    const reading = (async (): Promise<CreateGeneratorMessage> => {
      const read = sources.getSources(document);
      const known = new Set(read.listTerrainTypes().map((type) => type.toLowerCase()));
      const { rules, note } = await readGeneratorRules(read.facts);
      const catalogue = await read.readCatalogue?.().catch(() => undefined);

      return {
        kind: 'createGenerator',
        label: PANEL_GENERATOR.label,
        defaults: PANEL_GENERATOR.defaults,
        rules,
        rulesNote: note,
        biomes: listBiomeChoices((type) => known.has(type.toLowerCase()), catalogue),
        objects: await readWorldObjects(read.facts, catalogue),
        budget: readWorldBudget(),
        presets: listPresets(sources.state),
        usage: getRetailUsageTable(),
        catalogue,
      };
    })();

    generators.set(key, reading);
    for (const old of [...generators.keys()].slice(0, Math.max(0, generators.size - MAX_GENERATORS))) {
      generators.delete(old);
    }
    reading.catch(() => generators.get(key) === reading && generators.delete(key));
    return reading;
  };

  return {
    get,
    open(document, setup, isGenerationOn) {
      states.set(document, { setup, isUntitled: true, isGenerationOn, built: document.snapshot });
    },
    async rebuildWhenReady(document) {
      await sources.whenReady();

      const state = get(document);

      if (!state.isUntitled || state.isGenerationOn || state.built !== document.snapshot) {
        return;
      }
      const bytes = await buildBlankMap(state.setup, sources.getSources(document)).catch(() => undefined);
      const map = bytes && parseMap(bytes);

      if (map && get(document).built === document.snapshot) {
        document.snapshot = map;
        states.set(document, { ...get(document), built: map });
        redrawSnapshotViews(document);
      }
    },
    markSaved(document) {
      states.set(document, { ...get(document), isUntitled: false });
    },
    toStateMessage: (document, isOpening) => toStateMessage(document, isOpening),
    getShippedGenerator: () => getShippedGenerator(sources.state),
    generate,
    readGenerator: (document) => readGeneratorFor(document).then((message) => ({ ...message, budget: readWorldBudget(), presets: listPresets(sources.state) })),
    handle(document, message, reply) {
      if (message.kind === 'createSetup') {
        void rebuild(document, readBaseSetup(message.setup, get(document).setup), reply);
      } else if (message.kind === 'createGeneration') {
        states.set(document, { ...get(document), isGenerationOn: message.isOn === true });
      } else if (message.kind === 'createGenerate') {
        if (document.isReadOnly) {
          reply({ kind: 'createDone', report: vscode.l10n.t('This map is read-only: copy it into the workspace to generate into it.'), isGenerated: false });
        } else {
          void generate(document, message.settings).then(reply);
        }
      } else if (message.kind === 'createPresetSave') {
        void storePreset(sources.state, message.settings).then((selected) => {
          if (selected) {
            reply({ kind: 'createPresets', presets: listPresets(sources.state), selected });
          }
        });
      } else if (message.kind === 'createPresetDelete') {
        void removePreset(sources.state, String(message.name)).then(() => reply({ kind: 'createPresets', presets: listPresets(sources.state) }));
      } else {
        return false;
      }
      return true;
    },
  };
};
