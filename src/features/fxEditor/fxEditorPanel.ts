import * as vscode from 'vscode';
import { createHash } from 'crypto';
import { createPriorityQueue } from '../../core/createPriorityQueue';
import { createSerialQueue } from '../../core/createSerialQueue';
import { createDebouncer } from '../../core/debounce';
import { describeError } from '../../core/errors';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { readFxDefinition } from '../../formats/particles/particleIni';
import { EFFECT_KEYWORDS, REFERENCE_KEYWORDS, findEffectDefinition } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectDefinitionKind } from '../../game/fx/composedEffect';
import type { EffectContentAction } from '../../game/fx/composedEffectEdits';
import type { FxReference } from '../../game/fx/fxField';
import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';
import { pickEffectModel } from '../../services/fx/pickEffectModel';
import { mergeCatalogueEntries } from '../../game/fx/listCatalogueEffects';
import type { CatalogueEntry } from '../../game/fx/listCatalogueEffects';
import { previewEffectEdit } from '../../game/fx/previewEffectEdit';
import { answerSoundRequest } from '../../platform/webview/answerSoundRequest';
import { createPreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import { createSingletonPanel } from '../../platform/webview/singletonPanel';
import { createWriteTargetStore, findWriteTarget } from '../../services/archives/writeTargets';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import type { DefinitionEditServices } from '../../services/definitions/definitionEdits';
import { findViewUri } from '../../services/definitions/findViewUri';
import { EffectLibrary } from '../../services/effectLibrary';
import type { EntryLocator } from '../../services/entryLocator';
import { createDefinition } from '../../services/definitions/createDefinition';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import type { EffectChoice } from '../../game/fx/effectTemplates';
import { applyEffectAction, createDraftEffectContext, readComposedEffect } from '../../services/fx/composedEffects';
import { planNewEffect, stageDefinitions } from '../../services/fx/draftEffect';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { createLineCache, createParseCache } from '../../services/ini/workspaceText';
import { createFxFiles } from '../../services/fx/createFxFiles';
import { findParticleTexture, listParticleTextures } from '../../services/fx/particleTextures';
import { NEW_DEFINITIONS_URI, createFxDraft } from '../../services/fx/fxDraft';
import { saveFxDraft } from '../../services/fx/saveFxDraft';
import { saveFxTexture } from '../../services/fx/saveFxTexture';
import { sendTextureThumbnails } from '../../services/textureThumbnails';
import { readFxEditorMessage } from '../../webview/fxEditor/protocol';
import type { EffectPreview, FromFxEditorPage, ToFxEditorPage } from '../../webview/fxEditor/protocol';
import { createFxEditQueue } from './createFxEditQueue';
import { renderFxEditorPage } from './renderFxEditorPage';
import { saveCreatedTexture } from './saveCreatedTexture';

const REFRESH_DELAY = 250;
const KEPT_EFFECTS = 4;
const THUMBNAIL_LOADS = { concurrency: 4, reserved: 2, burst: 8 };

export interface ShownEffectRoot {
  kind: EffectDefinitionKind;
  name: string;
  uri: vscode.Uri;
  isDrafted?: boolean;
}

const NO_ENTRIES: readonly CatalogueEntry[] = [];

const hashText = (text: string) => createHash('sha1').update(text).digest('base64');

export const createFxEditorPanel = (
  context: vscode.ExtensionContext,
  documents: SageIniDocuments,
  index: SageIniIndex,
  archives: ArchiveModel,
  gameView: GameViewModel,
  locator: EntryLocator,
) => {
  const scripts = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  const settings = createPreviewSettingsStore(context.globalState, 'fx');
  const parses = createParseCache(documents);
  const targets = createWriteTargetStore(context.workspaceState);
  const draft = createFxDraft();
  const files = createFxFiles({ documents, draft });
  const services: DefinitionEditServices = { archives, gameView, index, parses, documents, targets, draft, fxFiles: files };
  const readShownText = async (uri: vscode.Uri) => (await files.read(uri)).text;
  const createLibrary = (from: vscode.Uri) =>
    new EffectLibrary(index, locator, from, readShownText, async (uri, keyword, name) => (await files.read(uri)).findDefinition(keyword, name));
  const queue = createSerialQueue();
  let shownRoot: ShownEffectRoot | undefined;
  let viewUri: vscode.Uri | undefined;
  let shown: (BuiltComposedEffect & { revision: number }) | undefined;
  let kept: (BuiltComposedEffect & { revision: number })[] = [];
  let revision = 0;
  let postedFingerprint: string | undefined;
  const sentTextures = new Map<string, string | null>();
  let isNewEffect = true;
  let watched = new Set<string>();
  let library: EffectLibrary | undefined;
  let wantsEffects = false;
  let effectFiles: { key: string; uris: Map<string, vscode.Uri> } | undefined;
  let listed: readonly (readonly CatalogueEntry[])[] | undefined;
  let toReveal: { effectKind: EffectDefinitionKind; name: string } | undefined;
  let toOpenGallery = false;
  let emptyNear: vscode.Uri | undefined;
  let rootsSeen: ShownEffectRoot[] = [];
  let lostRoots: ShownEffectRoot[] = [];
  let isPageReady = false;
  let textureListing: { uri: string; textures: Promise<ParticleTexture[]> } | undefined;
  const thumbnailLoads = createPriorityQueue(THUMBNAIL_LOADS);

  const findDefaultUri = (): vscode.Uri | undefined => {
    const active = vscode.window.activeTextEditor?.document.uri;

    if (emptyNear) {
      return emptyNear;
    }
    if (active && archives.loadOrder.findSource(active)) {
      return active;
    }

    const sources = archives.getSources();
    const base = (sources.find((each) => !each.base) ?? sources[0])?.baseUri ?? vscode.workspace.workspaceFolders?.[0]?.uri;

    return base && vscode.Uri.joinPath(base, 'data', 'ini', 'fxlist.ini');
  };
  const getLookupUri = (): vscode.Uri | undefined => {
    const near = viewUri ?? shownRoot?.uri ?? findDefaultUri();

    return viewUri || !near ? near : findViewUri(services, near);
  };
  const findKept = (asked: number) => kept.find((each) => each.revision === asked);
  const post = (message: ToFxEditorPage) => panel.post(message);
  const say = (text: string, isError = false) => post({ kind: 'status', text, isError });

  const refreshSoon = createDebouncer(() => {
    queue(() => refresh()).catch((error: unknown) => say(describeError(error), true));
  }, REFRESH_DELAY);

  const panel = createSingletonPanel<unknown, ToFxEditorPage>({
    viewType: 'bigfs.fxEditor',
    title: vscode.l10n.t('FX Editor'),
    column: vscode.ViewColumn.Beside,
    options: { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [scripts] },
    render: ({ webview }) => {
      postedFingerprint = undefined;
      sentTextures.clear();
      isNewEffect = true;
      wantsEffects = false;
      listed = undefined;
      isPageReady = false;
      rootsSeen = [];
      lostRoots = [];
      webview.html = renderFxEditorPage(
        webview.cspSource,
        webview.asWebviewUri(vscode.Uri.joinPath(scripts, 'fxEditor.js')).toString(),
        settings.renderBlock(),
      );
      return [
        vscode.workspace.onDidChangeTextDocument((event) => {
          parses.delete(event.document.uri);
          if (watched.has(event.document.uri.toString())) {
            refreshSoon.schedule();
          }
        }),
        vscode.workspace.onDidCloseTextDocument((document) => parses.delete(document.uri)),
        { dispose: refreshSoon.cancel },
      ];
    },
    onMessage: (message) =>
      queue(() => receive(message)).catch(async (error: unknown) => {
        await say(describeError(error), true);
      }),
    onDispose: () => {
      if (draft.count) {
        void queue(() => askOnClose()).catch(() => undefined);
      }
      shown = undefined;
      kept = [];
      watched = new Set();
      postedFingerprint = undefined;
      sentTextures.clear();
      parses.clear();
      effectFiles = undefined;
      listed = undefined;
    },
  });

  const readPreview = async (built: BuiltComposedEffect, from: vscode.Uri): Promise<EffectPreview> => {
    const root = findEffectDefinition(built.effect, built.effect.root)!;
    const file = await files.read(vscode.Uri.parse(root.source.uri));
    const definition = file.readDefinition(root.source.startLine);

    if (!definition) {
      return { systems: {}, fxLists: {}, textures: {}, notes: [] };
    }
    library ??= createLibrary(from);

    const held = await Promise.all(draft.trackedUris.map((uri) => files.read(vscode.Uri.parse(uri)).catch(() => undefined)));

    return library.collect(
      [readFxDefinition(definition)],
      [],
      (keyword, name) => [file, ...held].map((each) => each?.findDefinition(keyword, name)).find(Boolean),
    );
  };

  const syncDraft = async () => {
    files.expire();
    for (const uri of draft.trackedUris) {
      await files.read(vscode.Uri.parse(uri)).then(
        ({ base }) => draft.sync(uri, base),
        () => undefined,
      );
    }
  };

  const refresh = async (isForced = false) => {
    if (isForced) {
      postedFingerprint = undefined;
    }
    if (!shownRoot) {
      return;
    }
    const nextViewUri = findViewUri(services, shownRoot.uri);

    if (nextViewUri?.toString() !== viewUri?.toString()) {
      library = undefined;
    }
    viewUri = nextViewUri;
    await syncDraft();

    let built = await readComposedEffect(services, shownRoot, viewUri);

    if (typeof built === 'string' && shownRoot.isDrafted) {
      lostRoots.push(shownRoot);

      const context = createDraftEffectContext({ ...services, draft }, viewUri);
      let next: ShownEffectRoot | undefined;

      for (const each of [...rootsSeen].reverse()) {
        if (await context.lookup.findDefinition(each.kind, each.name)) {
          next = each;
          break;
        }
      }
      if (!next) {
        await showNothing();
        return;
      }
      shownRoot = next;
      isNewEffect = true;
      library = undefined;
      built = await readComposedEffect(services, shownRoot, viewUri);
    }

    await show(built);
  };

  const showNothing = async () => {
    shownRoot = undefined;
    viewUri = undefined;
    shown = undefined;
    watched = new Set();
    postedFingerprint = undefined;
    isNewEffect = true;
    await postDraft();
    await post({ kind: 'noEffect' });
    void sendEffects().catch(() => undefined);
  };

  const restoreLostRoot = async () => {
    const lost = lostRoots[lostRoots.length - 1];
    const from = lost && findViewUri(services, lost.uri);

    if (lost && from && (await createDraftEffectContext({ ...services, draft }, from).lookup.findDefinition(lost.kind, lost.name))) {
      lostRoots.pop();
      shownRoot = lost;
      isNewEffect = true;
      library = undefined;
    }
  };

  const show = async (built: BuiltComposedEffect | string) => {
    await postDraft();
    void sendEffects().catch(() => undefined);
    if (typeof built === 'string') {
      await say(built, true);
      return;
    }

    const preview = await readPreview(built, viewUri!);
    const writeTarget = findWriteTarget(archives, targets, viewUri!)?.label;
    const { textures, ...definitions } = preview;
    const unsent = Object.entries(textures).filter(([name, source]) => sentTextures.get(name) !== source);
    const fingerprint = hashText(JSON.stringify([built.effect, definitions, writeTarget]));

    watched = new Set(built.effect.definitions.map((each) => each.source.uri));
    if (fingerprint === postedFingerprint && !isNewEffect && !unsent.length) {
      return;
    }
    revision += 1;
    shown = { ...built, revision };
    kept = [...kept, shown].slice(-KEPT_EFFECTS);
    postedFingerprint = fingerprint;
    unsent.forEach(([name, source]) => sentTextures.set(name, source));
    await post({
      kind: 'effect',
      revision,
      effect: built.effect,
      preview: { ...definitions, textures: Object.fromEntries(unsent) },
      isNewEffect,
      ...(writeTarget ? { writeTarget } : {}),
    });
    isNewEffect = false;
  };

  const report = async (outcome: CopyOutcome) => {
    switch (outcome.kind) {
      case 'applied':
        await say(outcome.text);
        await postDraft();
        if (outcome.node) {
          await post({ kind: 'select', definition: outcome.node });
        }
        break;
      case 'refused':
        await say(outcome.reason, true);
        break;
      case 'stale':
        await say(vscode.l10n.t('A file changed since the effect was drawn; it has been read again'), true);
        break;
      case 'cancelled':
        await say(vscode.l10n.t('Nothing was written'));
        break;
    }
  };

  const sendEffects = async () => {
    const from = getLookupUri();

    if (!wantsEffects) {
      return;
    }
    await index.whenReady();

    const key = `${from?.toString()} ${index.revision}`;

    if (effectFiles?.key !== key) {
      const uris = new Map<string, vscode.Uri>();

      for (const keyword of ['FXList', 'FXParticleSystem', 'ParticleSystem']) {
        for (const name of index.getNames(keyword)) {
          const [place] = index.findDefinitions(keyword, name, from);

          if (place) {
            uris.set(place.uri.toString(), place.uri);
          }
        }
      }
      effectFiles = { key, uris };
    }

    const perFile = await Promise.all(
      [...effectFiles.uris.values(), ...(draft.has(NEW_DEFINITIONS_URI) ? [vscode.Uri.parse(NEW_DEFINITIONS_URI)] : [])].map((uri) =>
        files.read(uri).then(
          (file) => file.catalogue(),
          () => NO_ENTRIES,
        ),
      ),
    );

    if (listed && listed.length === perFile.length && perFile.every((entries, at) => entries === listed![at])) {
      return;
    }
    listed = perFile;
    await post({ kind: 'effects', effects: mergeCatalogueEntries(perFile) });
  };

  const openListed = async (kind: EffectDefinitionKind, name: string) => {
    const [place] = EFFECT_KEYWORDS[kind].flatMap((keyword) => index.findDefinitions(keyword, name, getLookupUri()));
    const near = shownRoot?.uri ?? findDefaultUri();

    if (near && EFFECT_KEYWORDS[kind].some((keyword) => draft.isNew(keyword, name))) {
      void open({ kind, name, uri: near }, false);
      return;
    }
    if (!place) {
      await say(vscode.l10n.t('{0} could not be found', name), true);
      return;
    }
    void open({ kind, name, uri: place.uri }, false);
  };

  const postReveal = async () => {
    if (toReveal && isPageReady) {
      await post({ kind: 'revealEffect', ...toReveal });
      toReveal = undefined;
    }
  };

  const postDraft = () => post({ kind: 'draft', count: draft.count });

  const save = async (isAsking: boolean): Promise<boolean> => {
    const from = getLookupUri();

    if (!draft.count || !from) {
      return true;
    }

    const outcome = await saveFxDraft(services, draft, from, isAsking);

    if (outcome.kind !== 'applied') {
      await report(outcome);
      if (!panel.isOpen() && outcome.kind === 'refused') {
        void vscode.window.showWarningMessage(outcome.reason);
      }
      return false;
    }
    library = undefined;
    files.expire();
    await index.syncOpenDocuments();
    for (const each of outcome.edits) {
      parses.delete(vscode.Uri.parse(each.uri));
    }
    await report(outcome);
    await postDraft();
    await refresh();
    return true;
  };

  const askOnClose = async () => {
    const saveChoice = vscode.l10n.t('Save');
    const discardChoice = vscode.l10n.t('Discard');
    const picked = await vscode.window.showWarningMessage(
      vscode.l10n.t('Save the changes made in the FX editor?'),
      { modal: true, detail: vscode.l10n.t('Cancel opens the editor again with your changes.') },
      saveChoice,
      discardChoice,
    );

    if (picked === discardChoice) {
      draft.clear();
    } else if (picked !== saveChoice || !(await save(true))) {
      panel.show({ preserveFocus: false });
    }
  };

  const edits = createFxEditQueue({
    findShown: findKept,
    async apply(built, action, isAsking) {
      const applied = await applyEffectAction(services, built, action, viewUri!, { isAsking });

      if (applied.rootName && shownRoot) {
        rootsSeen.push(shownRoot);
        shownRoot = { ...shownRoot, name: applied.rootName };
      }
      return applied;
    },
    report,
    show,
    refresh,
  });

  const previewEdit = async (action: EffectContentAction) => {
    const definition = shown && findEffectDefinition(shown.effect, action.definition);
    const snapshot = definition && shown!.snapshots[definition.id];

    if (!definition || !snapshot) {
      return;
    }

    const schema = await documents.getSchema();
    const read = previewEffectEdit(snapshot, action, (lines) => parseSageIni(lines, schema));

    if (!read) {
      return;
    }

    const key = read.name.toLowerCase();

    await post({
      kind: 'previewDefinitions',
      systems: 'nuggets' in read ? {} : { [key]: read },
      fxLists: 'nuggets' in read ? { [key]: read } : {},
    });
  };

  const sendNames = async (references: FxReference) => {
    if (references === 'texture') {
      const names = await locator.findNames((name) => /\.(tga|dds)$/.test(name), '**/*.{tga,dds}', viewUri);

      await post({ kind: 'names', references, names: [...new Set(names.map((name) => name.replace(/^.*[\\/]/, '').replace(/\.dds$/i, '.tga')))].sort() });
      return;
    }

    const keywords = REFERENCE_KEYWORDS[references] ?? [];
    const names = [...new Set(keywords.flatMap((keyword) => index.getNames(keyword)))].sort((a, b) => a.localeCompare(b));

    await post({ kind: 'names', references, names });
  };

  const listTextures = () => {
    const from = getLookupUri();

    if (!textureListing || textureListing.uri !== from?.toString()) {
      const listing = {
        uri: from?.toString() ?? '',
        textures: listParticleTextures({ index, gameView, locator, readLines: createLineCache({ isForgiving: true }) }, from),
      };

      textureListing = listing;
      listing.textures.catch(() => textureListing === listing && (textureListing = undefined));
    }
    return textureListing.textures;
  };

  const sendTextures = async () => {
    try {
      await post({ kind: 'particleTextures', textures: await listTextures() });
    } catch (error) {
      await say(describeError(error), true);
      await post({ kind: 'particleTextures', textures: [] });
    }
  };

  const sendThumbnails = async (names: string[]) => {
    const from = getLookupUri();

    if (!from) {
      await Promise.all(names.map((name) => post({ kind: 'textureThumbnail', name, missing: vscode.l10n.t('No effect is open') })));
      return;
    }
    thumbnailLoads.prioritise(names.map((name) => name.toLowerCase()));
    await sendTextureThumbnails(names, (name) => findParticleTexture({ gameView, locator }, name, from), (thumbnail) => post({ kind: 'textureThumbnail', ...thumbnail }), {
      queue: thumbnailLoads,
      isOpaque: false,
    });
  };

  const sendTexture = async (name: string) => {
    const from = getLookupUri();
    let source: string | null = null;

    if (from) {
      library ??= createLibrary(from);
      source = await library.getTexture(name).catch(() => null);
    }
    await post({ kind: 'texture', name, source });
  };

  const answerAside = (work: Promise<unknown>) => void work.catch((error: unknown) => say(describeError(error), true));

  const pickModel = async () => {
    const near = getLookupUri();

    if (!near) {
      return;
    }

    const model = await pickEffectModel(locator, near).catch(async (error: unknown) => {
      await say(describeError(error), true);
      return 'cancelled' as const;
    });

    if (model !== 'cancelled') {
      await post({ kind: 'model', model });
    }
  };

  const reveal = async (id: string, line: number) => {
    const definition = shown && findEffectDefinition(shown.effect, id);

    if (!definition) {
      return;
    }

    const position = new vscode.Position(line, 0);
    const editor = await vscode.window.showTextDocument(vscode.Uri.parse(definition.source.uri), { viewColumn: vscode.ViewColumn.One, preview: false });

    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  };

  const receive = async (value: unknown, isAutomated = false): Promise<void> => {
    const message: FromFxEditorPage | undefined = readFxEditorMessage(value);

    files.expire();

    switch (message?.kind) {
      case 'ready':
        postedFingerprint = undefined;
        sentTextures.clear();
        isNewEffect = true;
        isPageReady = true;
        if (shownRoot) {
          await refresh();
          await postReveal();
        } else {
          await showNothing();
        }
        await postGallery();
        break;
      case 'edit':
        await edits.run(message.revision, message.action, !isAutomated);
        break;
      case 'previewField':
        await previewEdit({ kind: 'setField', definition: message.definition, block: message.block, field: message.field, line: message.line, value: message.value });
        break;
      case 'previewKeys':
        await previewEdit({ kind: 'setKeys', definition: message.definition, keyKind: message.keyKind, keys: message.keys });
        break;
      case 'endPreview':
        await refresh(true);
        break;
      case 'names':
        await sendNames(message.references);
        break;
      case 'reveal':
        await reveal(message.definition, message.line);
        break;
      case 'undo':
      case 'redo':
        await syncDraft();
        if (message.kind === 'undo' ? draft.undo() : draft.redo()) {
          await restoreLostRoot();
          await refresh();
          await postDraft();
        } else {
          await refresh();
          await say(message.kind === 'undo' ? vscode.l10n.t('Nothing left to undo in the FX editor') : vscode.l10n.t('Nothing left to redo in the FX editor'));
        }
        break;
      case 'save':
        await save(!isAutomated);
        break;
      case 'discard':
        draft.reset();
        await refresh(true);
        await postDraft();
        void sendEffects().catch(() => undefined);
        break;
      case 'pickModel':
        await pickModel();
        break;
      case 'sampleEffect':
        answerAside(sampleEffect(message.choice, message.token));
        break;
      case 'createEffect':
        await createEffect(message.choice, message.name);
        break;
      case 'createLightObject': {
        const near = shownRoot?.uri ?? findDefaultUri();

        if (near) {
          void createLightObject(findViewUri(services, near));
        }
        break;
      }
      case 'listEffects':
        wantsEffects = true;
        listed = undefined;
        answerAside(sendEffects());
        break;
      case 'openEffect':
        await openListed(message.effectKind, message.name);
        break;
      case 'listTextures':
        answerAside(sendTextures());
        break;
      case 'textureThumbnails':
        answerAside(sendThumbnails(message.names));
        break;
      case 'texture':
        answerAside(sendTexture(message.name));
        break;
      case 'saveTexture':
        await saveCreatedTexture(
          {
            findShown: findKept,
            save: async (request) => {
              const outcome = await saveFxTexture({ archives, gameView, store: targets }, getLookupUri()!, request);

              if ('iniName' in outcome) {
                textureListing = undefined;
                library?.forgetTextures();
              }
              return outcome;
            },
            edit: (asked, action) => edits.run(asked, action, !isAutomated),
            say,
            announce: (name) => post({ kind: 'textureSaved', name }),
            announceFailure: () => post({ kind: 'textureSaveFailed' }),
          },
          message,
        );
        break;
      case 'keepSettings':
        await settings.keep(message.settings);
        break;
      case 'playSound':
        await answerSoundRequest(message, getLookupUri()!, post);
        break;
    }
  };

  const takeRoot = (opened: ShownEffectRoot) => {
    const isOther = !shownRoot || shownRoot.name.toLowerCase() !== opened.name.toLowerCase() || shownRoot.kind !== opened.kind;

    if (isOther) {
      if (shownRoot) {
        rootsSeen.push(shownRoot);
      }
      isNewEffect = true;
      library = undefined;
      textureListing = undefined;
    }
    shownRoot = opened;
  };

  const open = (opened: ShownEffectRoot, isRevealed = true) => {
    const isDrafted = EFFECT_KEYWORDS[opened.kind].some((keyword) => draft.isNew(keyword, opened.name));

    takeRoot({ ...opened, ...(isDrafted ? { isDrafted } : {}) });
    toReveal = isRevealed ? { effectKind: opened.kind, name: opened.name } : undefined;
    panel.show({ preserveFocus: false });
    return queue(async () => {
      await refresh();
      await postReveal();
    }).catch((error: unknown) => say(describeError(error), true));
  };

  const postGallery = async () => {
    if (toOpenGallery && isPageReady) {
      toOpenGallery = false;
      await post({ kind: 'openGallery' });
    }
  };

  const openEmpty = (isNewAsked: boolean, near?: vscode.Uri) => {
    emptyNear = near;
    toOpenGallery = isNewAsked;
    toReveal = undefined;
    shownRoot = undefined;
    viewUri = undefined;
    shown = undefined;
    panel.show({ preserveFocus: false });
    return queue(async () => {
      if (isPageReady) {
        await showNothing();
        await postGallery();
      }
    }).catch((error: unknown) => say(describeError(error), true));
  };

  const sampleEffect = async (choice: EffectChoice, token: number) => {
    await index.whenReady();

    const near = getLookupUri();

    if (!near) {
      return;
    }

    const context = createDraftEffectContext({ ...services, draft }, near);
    const planned = await planNewEffect(context, choice, undefined, (kind, name) => readComposedEffect(services, { kind, name }, near));

    if (typeof planned === 'string') {
      await say(planned, true);
      await post({ kind: 'sample', token, name: '' });
      return;
    }

    const parsed = planned.definitions.flatMap((each) => findParticleDefinitions(each.lines.join('\n')));
    const made = draft.has(NEW_DEFINITIONS_URI) ? await files.read(vscode.Uri.parse(NEW_DEFINITIONS_URI)) : undefined;
    const find = (keyword: string, name: string) =>
      parsed.find((each) => each.keyword === keyword && each.name.toLowerCase() === name.toLowerCase()) ?? made?.findDefinition(keyword, name);

    library ??= createLibrary(near);

    const preview = await library.collect([readFxDefinition(parsed[0])], [], find);

    await post({ kind: 'sample', token, name: planned.name, sample: { root: { kind: planned.kind, name: planned.name }, preview } });
  };

  const createEffect = async (choice: EffectChoice, given: string | undefined) => {
    await index.whenReady();

    const near = shownRoot?.uri ?? findDefaultUri();

    if (!near) {
      await say(vscode.l10n.t('Open a game or mod folder to make new FX in'), true);
      return;
    }

    const from = findViewUri(services, near);

    await syncDraft();

    const context = createDraftEffectContext({ ...services, draft }, from);
    const planned = await planNewEffect(context, choice, given, (kind, name) => readComposedEffect(services, { kind, name }, from));

    if (typeof planned === 'string') {
      await say(planned, true);
      return;
    }
    await stageDefinitions(draft, planned.definitions);
    const read = library;

    takeRoot({ kind: planned.kind, name: planned.name, uri: near, isDrafted: true });
    library = read;
    toReveal = { effectKind: planned.kind, name: planned.name };
    await refresh();
    void sendEffects().catch(() => undefined);
    await postReveal();
    await post({ kind: 'focusName' });
    await say(vscode.l10n.t('Made {0}; Save writes it into the mod', planned.name));
  };

  const createLightObject = async (from: vscode.Uri) => {
    const outcome = await createDefinition(services, undefined, from, { keyword: 'Object', template: 'light' });

    if (outcome.kind === 'applied') {
      await index.syncOpenDocuments();

      const uri = vscode.Uri.parse(outcome.flash.uri);

      await vscode.commands.executeCommand('bigfs.editObjectGraph', uri, outcome.flash.line);
      await vscode.commands.executeCommand('bigfs.previewObject', uri, outcome.flash.line);
      void vscode.window.showInformationMessage(outcome.text);
    } else if (outcome.kind === 'refused') {
      void vscode.window.showWarningMessage(outcome.reason);
    }
    return outcome;
  };

  return {
    open,
    openEmpty,
    receive: (message: unknown, isAutomated = false) => queue(() => receive(message, isAutomated)),
    get shown() {
      return shown;
    },
    dispose: panel.dispose,
  };
};
