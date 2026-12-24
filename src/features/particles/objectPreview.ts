import * as vscode from 'vscode';
import type { TextureOverrides, TextureOverrideWatch } from '../../services/textureOverrides';
import type { EntryLocator } from '../../services/entryLocator';
import { createDebouncer } from '../../core/debounce';
import { createSingletonPanel } from '../../platform/webview/singletonPanel';
import { createPreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import { EffectLibrary } from '../../services/effectLibrary';
import { composeEffectiveObject } from '../../services/ini/effectiveObject';
import { createObjectSceneReader } from '../../services/ini/objectSceneReader';
import type { ObjectSceneContext } from '../../services/ini/objectSceneReader';
import { findSceneFocus, readObjectScene } from '../../game/objects/objectScene';
import type { ObjectScene } from '../../game/objects/objectScene';
import { completeObjectScene } from '../../game/objects/completeObjectScene';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { composeObject } from '../../game/objects/objectComposition';
import { listPreloads } from '../../game/objects/listPreloads';
import { createSceneSender } from '../../formats/w3d/w3dSceneTransfer';
import type {
  ComposableObject,
  ObjectComposition,
  PartStatePicks,
} from '../../game/objects/objectComposition';
import type { AppearanceChoice } from '../../game/objects/objectAppearance';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import type { DetailLevel } from '../../game/objects/detailModels';
import { renderParticlePage } from './particlePreview';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { readWorkspaceLines } from '../../services/ini/workspaceText';
import type { FromPage, ToPage } from '../../webview/particles/protocol';
import { registerCommand } from '../../platform/commands';
import { answerSoundRequest } from '../../platform/webview/answerSoundRequest';
import { describeError } from '../../core/errors';

const TEMPLATE = /^(object|childobject|objectreskin)$/i;
const MAX_EFFECT_REFERENCES = 512;
const STATE =
  /^\s*(Default)?(Model)?ConditionState\b|^\s*(Idle)?AnimationState\b|^\s*TransitionState\b/i;
const findObjectAt = (parsed: SageDocument, line: number) =>
  parsed.blocks.find(
    (block) =>
      TEMPLATE.test(block.keyword) &&
      block.startLine <= line &&
      line <= block.endLine,
  );

const findObjectNamed = (parsed: SageDocument, name: string) =>
  parsed.blocks.find(
    (block) =>
      TEMPLATE.test(block.keyword) &&
      block.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
  );

const PREVIEWED_FILES = '**/*.{w3d,W3D,dds,DDS,tga,TGA,png,PNG,jpg,JPG,jpeg,JPEG}';
const MAX_PLANNED_CHOICES = 64;

const REDRAW_DELAY = 300;

const toNotice = (error: unknown): ToPage => ({
  kind: 'notice',
  message: describeError(error),
});

const createObjectPreview = (
  context: vscode.ExtensionContext,
  documents: SageIniDocuments,
  index: SageIniIndex,
  locator: EntryLocator | undefined,
  uri: vscode.Uri,
  name: string,
  onClose: () => void,
  overrides?: TextureOverrides,
) => {
  const library = new EffectLibrary(index, locator, uri);
  const reader = createObjectSceneReader({ documents, index, locator, uri });
  const scripts = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  const settings = createPreviewSettingsStore(context.globalState, 'object');
  let focusOffset = 0;
  let isReady = false;
  let compositionGeneration = 0;
  let sendGeneration = 0;
  let abilitiesGeneration = 0;
  let sentEffects = new Set<string>();
  let shownConditions: readonly string[] = [];
  let partStates: PartStatePicks = {};
  let appearance: AppearanceChoice = {};
  const sender = createSceneSender(reader.getDigest);
  const drawnStems = new Set<string>();
  let overrideWatch: TextureOverrideWatch | undefined;
  let filesRevision = locator?.revision;
  let forgetCount = 0;
  let planGeneration = 0;
  let lastComposed: { schema: SageIniSchema; context: ObjectSceneContext; object: ComposableObject } | undefined;

  const redrawSoon = createDebouncer(() => {
    send().catch((error: unknown) => panel.post(toNotice(error)));
  }, REDRAW_DELAY);
  const forgetSoon = createDebouncer(() => {
    sentEffects = new Set();
    filesRevision = locator?.revision;
    library.forgetTextures();
    sender.reset();
    forgetCount++;
    void panel.post({ kind: 'forgetModels' });
  }, REDRAW_DELAY);
  const forgetIfChanged = async () => {
    if (locator && locator.revision !== filesRevision) {
      sentEffects = new Set();
      filesRevision = locator.revision;
      sender.reset();
      forgetCount++;
      await panel.post({ kind: 'forgetModels' });
    }
  };

  const panel = createSingletonPanel<FromPage, ToPage>({
    viewType: 'bigfs.objectPreview',
    title: vscode.l10n.t('Object: {0}', name),
    column: { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    options: {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [scripts],
    },
    render: ({ webview }) => {
      webview.html = renderParticlePage(
        webview.cspSource,
        webview
          .asWebviewUri(vscode.Uri.joinPath(scripts, 'particles.js'))
          .toString(),
        { isObject: true, settingsBlock: settings.renderBlock() },
      );
      const files = vscode.workspace.createFileSystemWatcher(PREVIEWED_FILES);

      overrideWatch?.dispose();
      overrideWatch = overrides?.watch({
        draws: (stem) => drawnStems.has(stem),
        show: (stem, image) => void panel.post({ kind: 'textureOverride', stem, image }),
      });
      return [
        { dispose: () => overrideWatch?.dispose() },
        files,
        files.onDidChange(() => forgetSoon.schedule()),
        files.onDidCreate(() => forgetSoon.schedule()),
        files.onDidDelete(() => forgetSoon.schedule()),
        { dispose: forgetSoon.cancel },
        vscode.workspace.onDidChangeTextDocument((event) => {
          if (isReady && event.document.languageId === 'sage-ini') {
            redrawSoon.schedule();
          }
        }),
        { dispose: redrawSoon.cancel },
      ];
    },
    onMessage: (message): Promise<unknown> =>
      receive(message).catch((error: unknown) => panel.post(toNotice(error))),
    onDispose: () => {
      isReady = false;
      sendGeneration++;
      compositionGeneration++;
      abilitiesGeneration++;
      planGeneration++;
      onClose();
    },
  });

  const receive = async (message: FromPage): Promise<void> => {
    switch (message.kind) {
      case 'ready':
        isReady = true;
        sender.reset();
        appearance = {};
        shownConditions = [];
        partStates = {};
        await send();
        break;
      case 'loadAnimation': {
        let failure: unknown;
        const read = await reader.readAnimation(message.name).catch((error: unknown) => {
          failure = error;
          return { name: message.name };
        });

        await panel.post({ kind: 'animation', ...read });
        if (failure !== undefined) {
          await panel.post(toNotice(failure));
        }
        break;
      }
      case 'loadPartModel':
        await sendModel(message.name, message.textures, message.detail);
        break;
      case 'planPreload':
        await sendPreloadPlan(message.choices.slice(0, MAX_PLANNED_CHOICES));
        break;
      case 'setAppearance':
        appearance = message.choice;
        await forgetIfChanged();
        if (lastComposed) {
          await sendComposition(lastComposed.schema, lastComposed.context, lastComposed.object);
        }
        break;
      case 'setPartStates':
        partStates = message.states;
        if (lastComposed) {
          await sendComposition(lastComposed.schema, lastComposed.context, lastComposed.object);
        }
        break;
      case 'showState': {
        const conditions = message.conditions ?? [];
        const isChanged = conditions.join(' ') !== shownConditions.join(' ');

        shownConditions = conditions;
        if (isChanged && lastComposed) {
          await sendComposition(lastComposed.schema, lastComposed.context, lastComposed.object);
        }
        break;
      }
      case 'keepSettings':
        await settings.keep(message.settings);
        break;
      case 'revealDefinition':
        await revealDefinition();
        break;
      case 'openOnMap':
        await vscode.commands.executeCommand('bigfs.openOnMap', { template: name, near: uri });
        break;
      case 'showEffectiveDefinition': {
        const line = await findHeaderLine();

        if (line !== undefined) {
          await vscode.commands.executeCommand('bigfs.showEffectiveObject', uri, line);
        }
        break;
      }
      case 'loadDecal':
        await panel.post({
          kind: 'decal',
          name: message.name,
          url: await library.getTexture(`${message.name.replace(/\.[^.]*$/, '')}.tga`),
        });
        break;
      case 'playSound':
        await answerSoundRequest(message, uri, panel.post);
        break;
      case 'loadPartAnimation':
        await panel.post({
          kind: 'partAnimation',
          ...(await reader.readAnimation(message.name).catch(() => ({
            name: message.name,
          }))),
        });
        break;
    }
  };

  const findHeaderLine = async (): Promise<number | undefined> => {
    const parsed = parseSageIni(await readWorkspaceLines(uri), await documents.getSchema());

    return findObjectNamed(parsed, name)?.startLine;
  };

  const revealDefinition = async (): Promise<void> => {
    const line = await findHeaderLine();
    const position = new vscode.Position(line ?? 0, 0);

    await vscode.window.showTextDocument(uri, {
      viewColumn: vscode.ViewColumn.One,
      selection: new vscode.Range(position, position),
    });
  };

  const sendPreloadPlan = async (choices: readonly AppearanceChoice[]) => {
    if (!lastComposed) {
      return;
    }

    const generation = ++planGeneration;
    const { schema, context, object } = lastComposed;
    const planned = appearance;
    const sources = reader.createSources(schema, context, () => generation === planGeneration);
    const compositions: ObjectComposition[] = [];

    for (const choice of [planned, ...choices]) {
      await new Promise((resolve) => setImmediate(resolve));
      if (generation !== planGeneration) {
        return;
      }
      compositions.push(
        await composeObject(object, sources, shownConditions, choice, partStates),
      );
    }
    if (generation === planGeneration) {
      await panel.post({
        kind: 'preloadPlan',
        plan: listPreloads(object.scene, compositions, planned),
      });
    }
  };

  const sendComposition = async (
    schema: SageIniSchema,
    context: ObjectSceneContext,
    object: ComposableObject,
  ): Promise<void> => {
    const generation = ++compositionGeneration;

    planGeneration++;
    lastComposed = { schema, context, object };

    const composition = await composeObject(
      object,
      reader.createSources(schema, context, () => generation === compositionGeneration),
      shownConditions,
      appearance,
      partStates,
    ).catch(
      (error: unknown): ObjectComposition => ({
        parts: [],
        notes: [vscode.l10n.t('The composition could not be read: {0}', describeError(error))],
      }),
    );

    if (generation !== compositionGeneration) {
      return;
    }
    await panel.post({ kind: 'composition', composition });

    const unsent = composition.parts
      .flatMap((part) => part.effects ?? [])
      .filter(({ name }) => !sentEffects.has(name.toLowerCase()));

    if (unsent.length) {
      unsent.forEach(({ name }) => sentEffects.add(name.toLowerCase()));

      const { systems, fxLists, textures } = await library.collect(
        [],
        unsent.map(({ kind, name }) => ({ name, list: kind === 'fxList' })),
        '',
        MAX_EFFECT_REFERENCES,
      );

      await panel.post({ kind: 'partEffects', systems, fxLists, textures });
    }
  };

  const send = async (): Promise<void> => {
    const generation = ++sendGeneration;
    const isOutrun = () => generation !== sendGeneration;
    const schema = await documents.getSchema();
    const source = parseSageIni(
      await readWorkspaceLines(uri),
      schema,
    );
    const block = findObjectNamed(source, name);
    const header = block?.startLine;
    const composed =
      header === undefined
        ? undefined
        : await composeEffectiveObject(documents, index, uri, header);

    if (isOutrun()) {
      return;
    }
    if (header === undefined || composed === undefined) {
      await panel.post({
        kind: 'notice',
        message: vscode.l10n.t('The object is no longer where it was'),
      });
      return;
    }
    await index.whenReady();
    if (isOutrun()) {
      return;
    }
    await forgetIfChanged();

    const lines = composed.split('\n');
    const parsed = parseSageIni(lines, schema);
    const scene = readObjectScene(parsed, schema, reader.isFxList, reader.isParticleSystem, lines);

    if (!scene) {
      return;
    }

    const context = await reader.readSceneContext(schema);

    await completeObjectScene(scene, context, reader.createPreviewedContext());

    const effects = await library.collect(
      [],
      [
        ...scene.fx.map(({ name, isSystem }) => ({ name, list: !isSystem })),
        ...scene.states.flatMap((state) => [
          ...state.fx.map((name) => ({ name, list: true })),
          ...(state.fxEvents ?? []).map(({ name }) => ({ name, list: true })),
          ...state.particles.map(({ system }) => ({
            name: system,
            list: false,
          })),
        ]),
      ],
      '',
      MAX_EFFECT_REFERENCES,
    );

    if (isOutrun()) {
      return;
    }
    sentEffects = new Set([...Object.keys(effects.systems), ...Object.keys(effects.fxLists)]);
    await panel.post({
      kind: 'scene',
      restart: true,
      ...effects,
      fields: [],
      values: {},
      keys: [],
      comparing: false,
      budgets: [],
    });
    if (isOutrun()) {
      return;
    }
    await panel.post({
      kind: 'object',
      object: scene,
      focus: findSceneFocus(source, header + focusOffset, scene),
      definition: {
        keyword: block!.keyword,
        parent: block!.name?.split(/\s+/)[1],
        file: vscode.workspace.asRelativePath(uri, false),
        line: header,
      },
    });
    if (isOutrun()) {
      return;
    }
    void sendComposition(schema, context, { name: scene.name, parsed, scene }).catch((error: unknown) =>
      panel.post(toNotice(error)),
    );
    void sendAbilities(schema, context, parsed, scene).catch((error: unknown) => panel.post(toNotice(error)));
  };

  const sendAbilities = async (
    schema: SageIniSchema,
    context: ObjectSceneContext,
    parsed: SageDocument,
    scene: ObjectScene,
  ): Promise<void> => {
    const generation = ++abilitiesGeneration;
    const groups = await reader.listAbilities(schema, context, parsed, scene);

    if (generation !== abilitiesGeneration) {
      return;
    }

    const effects = new Map(
      groups
        .flatMap(({ abilities }) => abilities.flatMap((ability) => ability.effects))
        .map(({ kind, name }) => [`${kind}/${name}`.toLowerCase(), { name, list: kind === 'fxList' }]),
    );

    effects.forEach(({ name }) => sentEffects.add(name.toLowerCase()));

    const { systems, fxLists, textures } = await library.collect(
      [],
      [...effects.values()],
      '',
      MAX_EFFECT_REFERENCES,
    );

    if (generation === abilitiesGeneration) {
      await panel.post({ kind: 'abilities', groups, systems, fxLists, textures });
    }
  };

  const sendModel = async (
    name: string,
    textures?: TextureLayers,
    detail?: DetailLevel,
  ): Promise<void> => {
    const reply = { kind: 'partModel', name, textures, detail } as const;
    const asked = forgetCount;

    try {
      const built = await reader.readModel(name, textures, detail);

      if (asked !== forgetCount) {
        return;
      }
      if (!built) {
        await panel.post(reply);
        return;
      }

      const { scene, startsOver } = sender.send(built);

      const posted = [
        ...(startsOver ? [panel.post({ kind: 'forgetTextures' })] : []),
        panel.post({ ...reply, scene }),
      ];

      await Promise.all(posted);
      if (built.textureStems?.some((stem) => stem && !drawnStems.has(stem))) {
        built.textureStems.forEach((stem) => stem && drawnStems.add(stem));
        overrideWatch?.showHeld();
      }
    } catch (error) {
      if (asked === forgetCount) {
        await panel.post({ ...reply, error: describeError(error) });
      }
    }
  };

  const show = async (offset: number): Promise<void> => {
    focusOffset = offset;
    panel.show({ preserveFocus: true });
    if (isReady) {
      await send();
    }
  };

  return { show };
};

const openObjectPreviews = new Map<
  string,
  ReturnType<typeof createObjectPreview>
>();

const showObjectPreview = async (
  context: vscode.ExtensionContext,
  documents: SageIniDocuments,
  index: SageIniIndex,
  locator: EntryLocator | undefined,
  uri: vscode.Uri,
  line: number,
  overrides?: TextureOverrides,
): Promise<void> => {
  const parsed = parseSageIni(
    await readWorkspaceLines(uri),
    await documents.getSchema(),
  );
  const object = findObjectAt(parsed, line);

  if (!object) {
    void vscode.window.showInformationMessage(
      vscode.l10n.t('Put the cursor inside an Object, ChildObject or ObjectReskin'),
    );
    return;
  }

  const name = object.name?.split(/\s+/)[0] ?? 'Object';
  const key = `${uri.toString()}#${name.toLowerCase()}`;
  const preview =
    openObjectPreviews.get(key) ??
    createObjectPreview(context, documents, index, locator, uri, name, () =>
      openObjectPreviews.delete(key),
      overrides,
    );

  openObjectPreviews.set(key, preview);
  await preview.show(line - object.startLine);
};

const createObjectLensProvider = (): vscode.CodeLensProvider => ({
  provideCodeLenses(document) {
    const lenses: vscode.CodeLens[] = [];
    let inObject = false;

    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      const lens = (title: string) =>
        lenses.push(
          new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
            title,
            command: 'bigfs.previewObject',
            arguments: [document.uri, line],
          }),
        );

      if (/^(Object|ChildObject|ObjectReskin)\s/i.test(text)) {
        inObject = true;
        lens(vscode.l10n.t('▶ Preview object'));
      } else if (/^End\b/i.test(text)) {
        inObject = false;
      } else if (inObject && STATE.test(text)) {
        lens(vscode.l10n.t('▶ Preview state'));
      }
    }
    return lenses;
  },
});

const PREVIEWABLE =
  /^\s*(AnimationName|Animation|ParticleSysBone|\w*FX\w*|FXList)\s*=/i;

const createObjectActionProvider = (): vscode.CodeActionProvider => ({
  provideCodeActions(document, range) {
    const line = range.start.line;

    if (!PREVIEWABLE.test(document.lineAt(line).text)) {
      return [];
    }

    const action = new vscode.CodeAction(
      vscode.l10n.t('Preview on the object'),
      vscode.CodeActionKind.Empty,
    );

    action.command = {
      title: action.title,
      command: 'bigfs.previewObject',
      arguments: [document.uri, line],
    };
    return [action];
  },
});

export const registerObjectPreview = (
  context: vscode.ExtensionContext,
  selector: vscode.DocumentSelector,
  documents: SageIniDocuments,
  index: SageIniIndex,
  locator: EntryLocator | undefined,
  overrides?: TextureOverrides,
): vscode.Disposable[] => [
  vscode.languages.registerCodeLensProvider(
    selector,
    createObjectLensProvider(),
  ),
  vscode.languages.registerCodeActionsProvider(
    selector,
    createObjectActionProvider(),
  ),
  registerCommand(
    'bigfs.previewObject',
    async (uri?: vscode.Uri, line?: number) => {
      const editor = vscode.window.activeTextEditor;

      uri ??= editor?.document.uri;
      line ??= editor?.selection.active.line;
      if (uri && line !== undefined) {
        await showObjectPreview(context, documents, index, locator, uri, line, overrides);
      }
    },
  ),
];
