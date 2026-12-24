import { answerSoundRequest } from '../../platform/webview/answerSoundRequest';
import * as vscode from 'vscode';
import { readWorkspaceLines, readWorkspaceText } from '../../services/ini/workspaceText';
import type { EntryLocator } from '../../services/entryLocator';
import { NO_PENDING_CHANGES, applyPendingChanges, countPendingChanges, listPendingFields, prunePendingChanges, reducePendingChanges } from '../../formats/particles/particlePendingChanges';
import type { PendingChanges } from '../../formats/particles/particlePendingChanges';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { readFxDefinition } from '../../formats/particles/particleIni';
import type { IniDefinition } from '../../formats/particles/particleDefinitions';
import { pickEffectModel } from '../../services/fx/pickEffectModel';
import type { KeyKind, KeyValue } from '../../formats/particles/particleKeys';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { createParseCache } from '../../services/ini/workspaceText';
import type { DefinitionEditServices } from '../../services/definitions/definitionEdits';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import { applyPreviewChanges, writePreviewVariant } from '../../services/fx/previewChanges';
import { EffectLibrary } from '../../services/effectLibrary';
import { createSingletonPanel } from '../../platform/webview/singletonPanel';
import { createPreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import { DISCLOSURE_ROW_STYLE } from '../../platform/webview/disclosureRowStyle';
import { registerCommand } from '../../platform/commands';
import { createHistory } from '../../core/createHistory';
import { createFxDraft } from '../../services/fx/fxDraft';
import { saveFxDraft } from '../../services/fx/saveFxDraft';
import { saveDocuments } from '../../platform/saveDocuments';
import { describeError } from '../../core/errors';

const findDefinitionAt = (
  definitions: IniDefinition[],
  line: number,
): IniDefinition | undefined =>
  definitions.find(
    (definition) => definition.startLine <= line && line <= definition.endLine,
  );

const STALE_NOTICE =
  vscode.l10n.t('The file changed as the values were written, so nothing was written; they are still previewed');

type PendingOnOpen = 'apply' | 'keep';

interface PreviewState {
  pending: PendingChanges;
  held?: HeldBlock;
}

interface HeldBlock {
  lines: readonly string[];
  over: readonly string[];
}

const cutBlock = (text: string, definition: IniDefinition) => text.split(/\r?\n/).slice(definition.startLine, definition.endLine + 1);

interface FromParticlePage {
  kind?: string;
  id?: string;
  value?: number;
  line?: number;
  frame?: number;
  systems?: number;
  particles?: number;
  keyKind?: KeyKind;
  values?: Record<string, number>;
  on?: boolean;
  name?: string;
  keys?: KeyValue[];
  ids?: string[];
  pending?: PendingOnOpen;
  settings?: unknown;
}

const createParticlePreview = (
  context: vscode.ExtensionContext,
  services: Omit<DefinitionEditServices, 'parses'>,
  locator: EntryLocator | undefined,
  opened: vscode.Uri,
  name: string,
  onClose: () => void,
) => {
  const { index } = services;
  let uri = opened;
  const history = createHistory<PreviewState>({ pending: NO_PENDING_CHANGES });
  let knownBlock: string | undefined;
  let library = new EffectLibrary(index, locator, uri);
  const scripts = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  const settings = createPreviewSettingsStore(context.globalState, 'fx');
  let restartNext = true;
  let comparing = false;
  let updating: Promise<void> = Promise.resolve();
  let queued = false;
  let lastScene: Record<string, unknown> | undefined;
  const sentTextures = new Map<string, string | null>();
  let lastStatus:
    | { frame: number; systems: number; particles: number }
    | undefined;

  const panel = createSingletonPanel<FromParticlePage>({
    viewType: 'bigfs.particlePreview',
    title: vscode.l10n.t('Particles: {0}', name),
    column: { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    options: {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [scripts],
    },
    render: ({ webview }) => {
      sentTextures.clear();
      webview.html = renderParticlePage(
        webview.cspSource,
        webview
          .asWebviewUri(vscode.Uri.joinPath(scripts, 'particles.js'))
          .toString(),
        { isObject: false, settingsBlock: settings.renderBlock() },
      );
      return [
        vscode.workspace.onDidChangeTextDocument((event) => {
          if (event.document.uri.toString() === uri.toString()) {
            update();
          }
        }),
      ];
    },
    onMessage: (message): Promise<unknown> =>
      receive(message).catch((error: unknown) =>
        panel.post({ kind: 'notice', message: describeError(error) }),
      ),
    onDispose: () => {
      if (countChanges()) {
        void askOnClose().catch(() => onClose());
      } else {
        onClose();
      }
    },
  });

  const countChanges = () => countPendingChanges(history.current.pending) + (history.current.held ? 1 : 0);
  const writeServices = (): DefinitionEditServices => ({ ...services, parses: createParseCache(services.documents) });

  const restart = (): void => {
    restartNext = true;
    update();
  };

  const receive = async (message: FromParticlePage): Promise<void> => {
    switch (message?.kind) {
      case 'status':
        lastStatus = {
          frame: Number(message.frame),
          systems: Number(message.systems),
          particles: Number(message.particles),
        };
        break;
      case 'openOnMap': {
        const root = await readRootDefinition();

        if (root) {
          await vscode.commands.executeCommand('bigfs.openOnMap', {
            effect: { name: root.definition.name, list: root.definition.keyword === 'FXList' },
            near: uri,
          });
        }
        break;
      }
      case 'ready':
        sentTextures.clear();
        restart();
        break;
      case 'openInFxEditor':
        await openInFxEditor(message.pending);
        break;
      case 'compare':
        comparing = !!message.on;
        restartNext = true;
        update();
        break;
      case 'pickModel':
        await pickModel();
        break;
      case 'variant':
        await saveVariant(message.name);
        break;
      case 'keepSettings':
        await settings.keep(message.settings);
        break;
      case 'apply':
        await apply();
        break;
      case 'set':
      case 'setMany':
      case 'reset':
      case 'resetValues':
      case 'resetKeys':
      case 'keys':
        await changePending(message);
        break;
      case 'undo':
      case 'redo':
        await readRootDefinition();
        if (message.kind === 'undo' ? history.undo() : history.redo()) {
          restartNext = false;
          update();
        }
        break;
      case 'playSound':
        await answerSoundRequest(message, uri, panel.post);
        break;
      case 'reveal': {
        const editor = await vscode.window.showTextDocument(uri, {
          viewColumn: vscode.ViewColumn.One,
        });
        const position = new vscode.Position(Number(message.line) || 0, 0);

        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(new vscode.Range(position, position));
        break;
      }
    }
  };

  const findRoot = (text: string) => findParticleDefinitions(text).find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());

  const readRootDefinition = async (): Promise<
    { definition: IniDefinition; text: string } | undefined
  > => {
    const text = await readWorkspaceText(uri);
    const definition = findRoot(text);

    if (!definition) {
      return undefined;
    }

    const block = cutBlock(text, definition).join('\n');

    if (knownBlock !== undefined && knownBlock !== block && !countChanges()) {
      history.reset({ pending: NO_PENDING_CHANGES });
    }
    knownBlock = block;

    const held = history.current.held?.lines;

    if (!held) {
      return { definition, text };
    }

    const lines = text.split(/\r?\n/);

    lines.splice(definition.startLine, definition.endLine - definition.startLine + 1, ...held);

    const shown = lines.join('\n');

    return { definition: findRoot(shown)!, text: shown };
  };

  const changePending = async (message: FromParticlePage): Promise<void> => {
    const root = await readRootDefinition();
    const { pending, held } = history.current;
    const changed = root && reducePendingChanges(pending, message, root.text, root.definition.startLine);

    if (!changed) {
      return;
    }
    if (message.kind === 'reset') {
      history.change({ pending: changed });
    } else {
      history.change({ pending: changed, held }, message.kind === 'set' ? `set ${message.id}` : message.kind === 'keys' ? `keys ${message.keyKind}` : undefined);
    }
    update();
  };

  const followWrite = (outcome: Extract<CopyOutcome, { kind: 'applied' }>): void => {
    const written = vscode.Uri.parse(outcome.flash.uri);

    if (written.toString() === uri.toString()) {
      return;
    }
    uri = written;
    library = new EffectLibrary(index, locator, uri);
    void vscode.window.showInformationMessage(outcome.where ? `${outcome.text}: ${outcome.where}` : outcome.text);
  };

  const reportUnwritten = async (outcome: CopyOutcome): Promise<void> => {
    if (outcome.kind === 'refused') {
      await panel.post({ kind: 'notice', message: outcome.reason });
    } else if (outcome.kind === 'stale') {
      await panel.post({ kind: 'notice', message: STALE_NOTICE });
    }
  };

  const apply = async (): Promise<boolean> => {
    if (!countChanges()) {
      return false;
    }

    const file = await readWorkspaceText(uri);
    const definition = findRoot(file);
    const root = await readRootDefinition();

    if (!definition || !root) {
      return false;
    }

    const before = cutBlock(file, definition);
    const { pending, held } = history.current;
    let outcome: CopyOutcome;

    if (held && held.over.join('\n') !== before.join('\n')) {
      await panel.post({ kind: 'notice', message: vscode.l10n.t('{0} changed in its file since the last save, so nothing was written; Reset all reads it again', name) });
      return false;
    }
    if (held) {
      const draft = createFxDraft();
      const shown = applyPendingChanges(root.text, root.definition.startLine, pending)!;
      const lines = cutBlock(shown.text, shown.definition);

      draft.stage(uri.toString(), { startLine: definition.startLine, lines: before }, { line: definition.startLine, remove: before.length, insert: lines });
      outcome = draft.count ? await saveFxDraft(writeServices(), draft, uri, true) : { kind: 'cancelled' };
    } else {
      outcome = await applyPreviewChanges(writeServices(), { uri, name }, pending, { isAsking: true });
      if (outcome.kind === 'applied') {
        await saveDocuments(outcome.edits);
      }
    }

    if (outcome.kind !== 'applied') {
      await reportUnwritten(outcome);
      return false;
    }
    followWrite(outcome);
    const written = await readWorkspaceText(uri);
    const over = cutBlock(written, findRoot(written)!);

    history.rewrite((state) => ({ ...state, held: { lines: state.held?.lines ?? before, over } }), { pending: NO_PENDING_CHANGES });
    knownBlock = undefined;
    update();
    return true;
  };

  const askOnClose = async (): Promise<void> => {
    const saveChoice = vscode.l10n.t('Save');
    const discardChoice = vscode.l10n.t('Discard');
    const picked = await vscode.window.showWarningMessage(
      vscode.l10n.t('Save the changes to {0}?', name),
      { modal: true, detail: vscode.l10n.t('Cancel opens the preview again with your changes.') },
      saveChoice,
      discardChoice,
    );

    if (picked === discardChoice || (picked === saveChoice && (await apply()))) {
      onClose();
      return;
    }
    panel.show({ preserveFocus: false });
  };

  const saveVariant = async (given?: string): Promise<void> => {
    const outcome = await writePreviewVariant(writeServices(), { uri, name }, history.current.pending, { isAsking: given === undefined, name: given });

    if (outcome.kind !== 'applied') {
      await reportUnwritten(outcome);
      return;
    }
    history.change({ pending: NO_PENDING_CHANGES, held: history.current.held });
    update();
    void vscode.window.showInformationMessage(outcome.text);
  };

  const openInFxEditor = async (given?: PendingOnOpen): Promise<void> => {
    const count = countChanges();

    if (count) {
      const applyFirst = vscode.l10n.t('Save and open');
      const keep = vscode.l10n.t('Open without them');
      const choice =
        given ??
        (await vscode.window
          .showInformationMessage(
            vscode.l10n.t('{0} changes in the preview are not saved. The FX Editor reads the file, so it opens without them.', count),
            { modal: true, detail: vscode.l10n.t('Save them first, or open the editor and keep them previewed here until you save or reset them.') },
            applyFirst,
            keep,
          )
          .then((picked) => (picked === applyFirst ? 'apply' : picked === keep ? 'keep' : undefined)));

      if (!choice || (choice === 'apply' && !(await apply()))) {
        return;
      }
    }

    const root = await readRootDefinition();

    if (root) {
      await vscode.commands.executeCommand('bigfs.editFx', uri, root.definition.name, root.definition.keyword === 'FXList' ? 'fxList' : 'particleSystem');
    }
  };

  const pickModel = async (): Promise<void> => {
    if (!locator) {
      return;
    }

    const model = await pickEffectModel(locator, uri);

    if (model !== 'cancelled') {
      await panel.post({ kind: 'model', model });
    }
  };

  const update = (): void => {
    if (queued) {
      return;
    }
    queued = true;
    updating = updating
      .then(() => {
        queued = false;
        return send();
      })
      .catch(async (error: unknown) => {
        await panel.post({
          kind: 'notice',
          message: describeError(error),
        });
      });
  };

  const readParticleBudgets = async (): Promise<{ lod: string; max: number }[]> => {
    const budgets: { lod: string; max: number }[] = [];

    for (const name of index.getNames('StaticGameLOD')) {
      const [place] = index.findDefinitions('StaticGameLOD', name);

      if (!place) {
        continue;
      }

      const lines = (await readWorkspaceLines(place.uri)).slice(place.line + 1, place.endLine);
      const max = lines
        .map((line) => /^\s*MaxParticleCount\s*=\s*(\d+)/i.exec(line))
        .find(Boolean)?.[1];

      if (max !== undefined) {
        budgets.push({ lod: name, max: Number(max) });
      }
    }
    return budgets.sort((a, b) => a.max - b.max);
  };

  const send = async (): Promise<void> => {
    await index.whenReady();

    const root = await readRootDefinition();

    if (!root) {
      await panel.post({
        kind: 'notice',
        message: vscode.l10n.t('{0} is no longer in the file', name),
      });
      return;
    }

    const { startLine } = root.definition;
    const pruned = prunePendingChanges(root.text, startLine, history.current.pending);
    const { gone } = pruned;
    const pending = pruned.changes;

    if (gone) {
      history.rewrite((state) => state, { ...history.current, pending });
    }

    const { text, definition } = comparing ? root : applyPendingChanges(root.text, startLine, pending)!;
    const previewed = readFxDefinition(definition);
    const { systems, fxLists, textures, notes } = await library.collect(
      [previewed],
      [],
      text,
    );
    const unsent = Object.entries(textures).filter(([texture, source]) => sentTextures.get(texture) !== source);

    unsent.forEach(([texture, source]) => sentTextures.set(texture, source));
    lastScene = {
      kind: 'scene',
      restart: restartNext,
      root: {
        kind: definition.keyword === 'FXList' ? 'fxList' : 'system',
        name: definition.name,
        line: definition.startLine,
      },
      systems,
      fxLists,
      textures: Object.fromEntries(unsent),
      notes,
      fields: listPendingFields(root.text, startLine, pending),
      values: Object.fromEntries(pending.values),
      keys: Object.keys(pending.keys),
      comparing: comparing,
      isRestored: !!history.current.held,
      budgets: await readParticleBudgets(),
    };
    await panel.post(lastScene);
    if (gone) {
      await panel.post({
        kind: 'notice',
        message:
          gone === 1
            ? vscode.l10n.t('1 changed value was dropped: the block no longer has its field')
            : vscode.l10n.t('{0} changed values were dropped: the block no longer has their fields', gone),
      });
    }
    restartNext = false;
  };

  const show = (): void => {
    const opened = panel.isOpen();

    panel.show({ preserveFocus: true });
    if (opened) {
      restart();
    }
  };

  return {
    show,
    receive,
    settled: () => updating,
    dispose: panel.dispose,
    get lastScene() {
      return lastScene;
    },
    get lastStatus() {
      return lastStatus;
    },
  };
};

type ParticlePreview = ReturnType<typeof createParticlePreview>;

const openParticlePreviews = new Map<string, ParticlePreview>();

const showParticlePreview = (
  context: vscode.ExtensionContext,
  services: Omit<DefinitionEditServices, 'parses'>,
  locator: EntryLocator | undefined,
  uri: vscode.Uri,
  name: string,
): ParticlePreview => {
  const key = `${uri.toString()}#${name.toLowerCase()}`;
  const preview =
    openParticlePreviews.get(key) ??
    createParticlePreview(context, services, locator, uri, name, () =>
      openParticlePreviews.delete(key),
    );

  openParticlePreviews.set(key, preview);
  preview.show();
  return preview;
};

export interface ParticlePageOptions {
  isObject: boolean;
  settingsBlock: string;
}

export const renderParticlePage = (
  source: string,
  script: string,
  { isObject, settingsBlock }: ParticlePageOptions,
): string =>
  renderWebviewPage({
    allow: { img: 'data:', script: source },
    scriptFiles: [script],
    style: `
html, body { height: 100%; margin: 0; overflow: hidden; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
#viewer { height: 100%; }
canvas { width: 100%; height: 100%; display: block; cursor: grab; }
#hud { position: absolute; left: 8px; top: 6px; font: 11px var(--vscode-editor-font-family); color: #ddd; text-shadow: 0 1px 2px #000; pointer-events: none; white-space: pre; }
h3 { margin: 12px 0 4px; font-size: 11px; text-transform: uppercase; opacity: 0.75; }
.row { display: flex; gap: 6px; align-items: center; margin: 3px 0; flex-wrap: wrap; }
button, select, input { font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); padding: 2px 8px; cursor: pointer; }
button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
.field { display: grid; grid-template-columns: 112px 1fr 64px 18px; gap: 4px; align-items: center; margin: 2px 0; }
.field label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.field.changed label { color: var(--vscode-gitDecoration-modifiedResourceForeground, #e2c08d); font-weight: 600; }
.field input[type=number] { width: 60px; }
#scaleSpace, #scaleTime, #varyAmount { width: 52px; }
button.on { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
.field input[type=range] { width: 100%; }
.field.colour-field { grid-template-columns: 64px 1fr 44px 18px; }
.field-reset { visibility: hidden; width: 18px; padding: 0; border: none; color: inherit; background: none; }
.field-reset:hover { background: var(--vscode-toolbar-hoverBackground, #8883); }
.field.changed .field-reset { visibility: visible; }
#header .header-title { flex-wrap: nowrap; }
#header .header-title > strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
button:disabled { opacity: 0.5; cursor: default; }
.colour-field > input[type=number] { width: 44px; box-sizing: border-box; }
.colour-parts { display: flex; gap: 3px; align-items: center; min-width: 0; }
.colour-parts input[type=number] { width: 0; flex: 1 1 0; min-width: 0; box-sizing: border-box; }
#handles { position: absolute; inset: 0; pointer-events: none; cursor: default; }
#flash { position: absolute; inset: 0; pointer-events: none; }
#notes div { opacity: 0.8; margin: 2px 0; }
.stats-lines { white-space: pre-wrap; overflow-wrap: anywhere; font: 11px var(--vscode-editor-font-family); }
.stats-table { border-collapse: collapse; font-size: 11px; margin-top: 4px; }
.stats-table td { padding: 1px 6px 1px 0; }
.stats-table thead td { opacity: 0.7; }
#stats .over { color: var(--vscode-errorForeground, #f66); }
#stats .within { color: var(--vscode-testing-iconPassed, #73c991); }
#stats .row span { margin-left: 4px; }
.curve { display: block; max-width: 100%; margin: 2px 0 4px; cursor: crosshair; touch-action: none; }
.curve-heading { margin: 8px 0 2px; font-weight: 600; }
.curve-heading .muted { font-weight: normal; font-size: 11px; }
#curves input[type=number] { width: 52px; }
#curves input[type=color] { width: 36px; height: 20px; padding: 0; }
#notice { color: var(--vscode-errorForeground); }
.muted { opacity: 0.7; }
#objectAppearance label, #objectAppearance summary { overflow-wrap: anywhere; min-width: 0; }
.appearance-group { margin: 2px 0; }
.appearance-group > summary { cursor: pointer; padding: 2px 0; }
.appearance-value { float: right; max-width: 55%; opacity: 0.7; text-align: right; }
.appearance-option { display: flex; gap: 5px; align-items: flex-start; margin: 2px 0 2px 14px; }
.appearance-option > input { flex: none; }
.appearance-group > select { margin-left: 14px; }
.appearance-note { display: block; font-size: 11px; opacity: 0.7; }
#objectAppearanceReset { margin-top: 5px; }
#objectAppearanceReset:disabled { display: none; }
#objectRandomTexture { max-width: 100%; }
.state-group > summary, .effect-rest > summary, .effect-occasion > summary { cursor: pointer; padding: 2px 0; overflow-wrap: anywhere; }
.state-row { display: block; box-sizing: border-box; width: 100%; margin: 1px 0; padding: 3px 6px; border: none; border-radius: 2px; text-align: left; color: inherit; background: none; }
.state-group > .state-row { padding-left: 18px; }
.state-row:hover { background: var(--vscode-list-hoverBackground); }
.state-row[aria-pressed="true"] { color: var(--vscode-list-activeSelectionForeground); background: var(--vscode-list-activeSelectionBackground); }
.state-title, .state-detail { display: block; overflow-wrap: anywhere; }
.state-title::first-letter { text-transform: uppercase; }
.state-detail, .effect-detail { font-size: 11px; opacity: 0.7; }
.effect { display: flex; gap: 4px; align-items: flex-start; margin: 2px 0; }
.effect > input { flex: none; }
.effect-text > span { display: block; overflow-wrap: anywhere; }
.effect-rest { margin-top: 4px; }
.effect-occasion { margin-left: 10px; }
.voice-group { margin: 2px 0; }
.voice-group > summary { cursor: pointer; padding: 2px 0; }
.voice { display: flex; gap: 6px; align-items: center; margin: 2px 0 2px 12px; }
.voice > button { flex: none; width: 26px; }
.voice-text { min-width: 0; }
.voice-name { font-size: 11px; overflow-wrap: anywhere; }
.ability-group { margin: 2px 0; }
.ability-group > summary { cursor: pointer; padding: 2px 0; }
.ability { display: flex; gap: 6px; align-items: flex-start; margin: 3px 0 3px 12px; }
.ability-play { flex: none; width: 26px; }
.ability-play[aria-pressed="true"] { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
.ability-text { min-width: 0; }
.ability-title { overflow-wrap: anywhere; }
.ability-trigger, .ability-effects, .ability-sound { font-size: 11px; overflow-wrap: anywhere; }
.ability-effects > summary { cursor: pointer; opacity: 0.8; }
.ability-effect > span { display: block; }
.ability-effect { margin: 2px 0 2px 12px; }
.ability-sound { display: flex; gap: 4px; align-items: center; margin-top: 2px; }
.ability-sound > button { flex: none; width: 22px; padding: 0 2px; }
${DISCLOSURE_ROW_STYLE}
.panel-filter { width: 100%; box-sizing: border-box; margin-bottom: 4px; padding: 3px 5px; }
.panel-filter[hidden] { display: none; }
.composition-group { margin: 2px 0; }
.composition-source, .composition-binding { display: block; font-size: 11px; }
.composition-part, .composition-sub { padding-left: 4px; }
.composition-group .disclosure-members > .muted { padding-left: 4px; margin-top: 2px; }
kbd { font-size: 10px; opacity: 0.7; }
#context, #context > * { min-width: 0; }
.preview-object .effect-only, .preview-effect .object-only { display: none !important; }
#header { padding-bottom: 4px; }
.about { opacity: 0.7; cursor: help; font-weight: normal; }
.preview-effect #header { position: sticky; top: -8px; z-index: 1; margin-top: -8px; padding-top: 8px; background: var(--vscode-sideBar-background, #fff); border-bottom: 1px solid var(--vscode-panel-border); }
#title { overflow-wrap: anywhere; }
#objectSource { font-size: 11px; overflow-wrap: anywhere; }
#objectSource:empty, #objectKind:empty { display: none; }
.section-count { margin-left: 6px; padding: 0 6px; border-radius: 9px; font-size: 11px; font-weight: normal; color: var(--vscode-badge-foreground, #fff); background: var(--vscode-badge-background, #616161); }
.section-count:empty { display: none; }
.section-hint { font-size: 11px; font-weight: normal; }
.look-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0 2px; }
.look-chips:empty { display: none; }
.look-chip { padding: 1px 8px; border: 1px solid var(--vscode-panel-border, #8886); border-radius: 10px; font-size: 11px; color: inherit; background: none; cursor: pointer; }
.look-chip:hover { background: var(--vscode-list-hoverBackground); }
.look-chip > b { font-weight: 600; }
.state-advanced { margin-top: 6px; }
.state-advanced > summary { cursor: pointer; padding: 2px 0; opacity: 0.8; }
.state-advanced > .state-group { margin-left: 10px; }
.see-also { margin-left: 6px; padding: 0 4px; border: none; font-size: 11px; color: var(--vscode-textLink-foreground, #3794ff); background: none; cursor: pointer; }
.see-also:hover { text-decoration: underline; }
.ini-name { font-family: var(--vscode-editor-font-family); font-size: 11px; opacity: 0.7; }
.effect-count { opacity: 0.7; font-size: 11px; }
#objectLoading { margin: 8px 0; }
`,
    body: `${settingsBlock}
<div id="viewer"></div>
<canvas id="handles"></canvas><div id="flash"></div><div id="hud"></div>
<div id="context" class="${isObject ? 'preview-object' : 'preview-effect'}">
  <div id="header">
    <div class="row header-title"><strong id="title"></strong><span id="objectKind" class="muted object-only"></span><span class="spacer"></span><span id="openMenu"></span><span id="saveMenu" class="effect-only"></span></div>
    <div id="objectSource" class="muted object-only"></div>
    <div class="row object-only">
      <button id="objectAppearanceReset" title="${vscode.l10n.t('Back to the object as it is created: no upgrade, no damage, normal weather')}">${vscode.l10n.t('Reset look')}</button>
    </div>
    <div id="lookChips" class="look-chips object-only" aria-label="${vscode.l10n.t('The look shown')}"></div>
  </div>
  <div id="notice"></div>
  <div id="objectLoading" class="muted object-only">${vscode.l10n.t('Loading the object…')}</div>
  <div id="object" hidden>
    <details class="viewer-section" open hidden id="objectAppearanceSection"><summary>${vscode.l10n.t('Appearance')}</summary>
      <div id="objectAppearance"></div>
    </details>
    <details class="viewer-section" open id="objectStatesSection"><summary>${vscode.l10n.t('State and animation')}<span id="objectStatesCount" class="section-count"></span></summary>
      <input id="objectStateFilter" class="panel-filter" type="search" placeholder="${vscode.l10n.t('Search states, animations and effects')}">
      <div id="objectStates"></div>
      <div id="objectNotice" class="muted"></div>
      <div id="objectParts" class="muted"></div>
    </details>
    <details class="viewer-section" open hidden id="objectEffectsSection"><summary>${vscode.l10n.t('Effects')}<span id="objectEffectsCount" class="section-count"></span> <span class="muted section-hint">${vscode.l10n.t('playing now')}</span></summary>
      <div id="objectElements"></div>
    </details>
    <details class="viewer-section" hidden id="objectAbilitiesSection"><summary>${vscode.l10n.t('Abilities and effects')}<span id="objectAbilitiesCount" class="section-count"></span> <span class="muted section-hint">${vscode.l10n.t('all it can play')}</span></summary>
      <input id="objectAbilityFilter" class="panel-filter" type="search" placeholder="${vscode.l10n.t('Filter abilities, weapons and effects')}">
      <div id="objectAbilities"></div>
    </details>
    <details class="viewer-section" open hidden id="objectCompositionSection"><summary>${vscode.l10n.t('Composition')}<span id="objectCompositionCount" class="section-count"></span></summary>
      <div id="objectComposition"></div>
    </details>
    <details class="viewer-section" hidden id="objectVoicesSection"><summary>${vscode.l10n.t('Voices')}<span id="objectVoicesCount" class="section-count"></span></summary>
      <input id="objectVoiceFilter" class="panel-filter" type="search" placeholder="${vscode.l10n.t('Filter voices and sounds')}">
      <div id="objectVoices"></div>
    </details>
  </div>
  <details class="viewer-section effect-only" open id="effectView"><summary>${vscode.l10n.t('Emitter')}</summary>
    <div class="row">
      <label title="${vscode.l10n.t('The shape particles are born in; drag its yellow handles to size it')}"><input type="checkbox" id="showVolume"> ${vscode.l10n.t('Show the emitter\'s shape')}</label>
    </div>
    <div class="row">
      <button id="pickModel" title="${vscode.l10n.t('Show the effect on a model, started at one of its bones')}">${vscode.l10n.t('On a model…')}</button> <select id="bone" hidden></select>
    </div>
  </details>
  <div id="editing" class="effect-only">
  <details class="viewer-section" open><summary>${vscode.l10n.t('Timeline and curves')}</summary>
    <div id="timeline"></div>
    <div id="curves"></div>
  </details>
  <details class="viewer-section" open><summary>${vscode.l10n.t('Values')} <span class="muted section-hint">${vscode.l10n.t('preview only until saved')}</span></summary>
  <div class="row"><span id="toolsMenu"></span></div>
  <div id="tools" hidden>
  <div class="row" title="${vscode.l10n.t('Scales every length, speed and duration together, so the effect stays the same effect: previewed until saved')}">${vscode.l10n.t('Scale: size ×')} <input id="scaleSpace" type="number" value="1" step="0.1" min="0.05"> ${vscode.l10n.t('time ×')} <input id="scaleTime" type="number" value="1" step="0.1" min="0.05"> <button id="scale">${vscode.l10n.t('Scale')}</button></div>
  <div class="row"><button id="compare" title="${vscode.l10n.t('Show the block as written, then with the values here, to compare (C)')}">${vscode.l10n.t('A/B: as written')}</button> <button id="vary" title="${vscode.l10n.t('Nudge every value up to the amount either way, to try variations')}">${vscode.l10n.t('Vary ±')}</button><input id="varyAmount" type="number" value="15" step="5" min="1">%</div>
  </div>
  <div id="fields"></div>
  <div class="row muted">${vscode.l10n.t('Modules, nuggets and the systems it starts:')}<button id="editStructure" class="see-also">${vscode.l10n.t('edit them in the FX Editor')}</button></div>
  </details>
  </div>
</div>
<details class="viewer-section" id="loadSection"><summary>${vscode.l10n.t('Particle load')} <span class="muted section-hint">${vscode.l10n.t('how heavy the effects are')}</span></summary>
  <div id="stats"></div>
  <div id="notes"></div>
</details>`,
  });

const createParticleLensProvider = (): vscode.CodeLensProvider => ({
  provideCodeLenses(document) {
    return findParticleDefinitions(document.getText()).map(
      (definition) =>
        new vscode.CodeLens(
          new vscode.Range(definition.startLine, 0, definition.startLine, 0),
          {
            title:
              definition.keyword === 'FXList'
                ? vscode.l10n.t('▶ Preview FX list')
                : vscode.l10n.t('▶ Preview particle system'),
            command: 'bigfs.previewParticles',
            arguments: [document.uri, definition.name],
          },
        ),
    );
  },
});

export const registerParticlePreview = (
  context: vscode.ExtensionContext,
  selector: vscode.DocumentSelector,
  services: Omit<DefinitionEditServices, 'parses'>,
  locator: EntryLocator | undefined,
): vscode.Disposable[] => [
  vscode.languages.registerCodeLensProvider(
    selector,
    createParticleLensProvider(),
  ),
  registerCommand(
    'bigfs.previewParticles',
    (uri?: vscode.Uri, name?: string) => {
      const editor = vscode.window.activeTextEditor;

      if (!uri || !name) {
        const found =
          editor &&
          findDefinitionAt(
            findParticleDefinitions(editor.document.getText()),
            editor.selection.active.line,
          );

        if (!editor || !found) {
          void vscode.window.showInformationMessage(
            vscode.l10n.t('Put the cursor inside an FXParticleSystem, ParticleSystem or FXList block'),
          );
          return;
        }
        uri = editor.document.uri;
        name = found.name;
      }
      return showParticlePreview(context, services, locator, uri, name);
    },
  ),
];
