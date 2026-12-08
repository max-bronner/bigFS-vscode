import type * as vscode from 'vscode';
import { createToolRegistry } from '../../core/toolRegistry';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { findAnimation, parseW3dAnimations } from '../../formats/w3d/w3dAnimation';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import { buildW3dScene, loadSkeleton } from '../../formats/w3d/w3dScene';
import type { ModelScene, SceneSkeleton } from '../../formats/w3d/w3dScene';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import { readTopBlocks } from '../../game/objects/cahSystem';
import { completeObjectScene } from '../../game/objects/completeObjectScene';
import type { PreviewedContext, SceneContext } from '../../game/objects/completeObjectScene';
import { readLevelTables } from '../../game/objects/creationUpgrades';
import { getDetailModel } from '../../game/objects/detailModels';
import type { DetailLevel } from '../../game/objects/detailModels';
import { listModelSubObjects } from '../../game/objects/listModelSubObjects';
import { listObjectAbilities } from '../../game/objects/objectAbilities';
import type { AbilityDefinitionKind, AbilityGroup } from '../../game/objects/objectAbilities';
import type { ComposableObject, CompositionSources } from '../../game/objects/objectComposition';
import { readObjectScene } from '../../game/objects/objectScene';
import type { ObjectScene } from '../../game/objects/objectScene';
import { readSunDirection } from '../../game/objects/objectShadows';
import { sliceDefinition } from '../../game/objects/sliceDefinition';
import { readObjectUnitProfile } from '../../game/objects/unitProfile';
import type { UnitProfile } from '../../game/objects/unitProfile';
import { createDecodeCache } from '../../node/decodeCache';
import { decodePng } from '../../node/png';
import type { EntryLocator } from '../entryLocator';
import { composeEffectiveObject } from './effectiveObject';
import type { SageIniDocuments } from './sageIniDocuments';
import type { SageIniIndex } from './sageIniIndex';
import { createLineCache, readWorkspaceLines } from './workspaceText';

export const TEMPLATE_KEYWORDS = ['Object', 'ChildObject', 'ObjectReskin'];
const MAX_DEFINITION_LINES = 256;
const MAX_PAD_LINES = 4096;
const ABILITY_KEYWORDS: Record<AbilityDefinitionKind, string[]> = {
  FXList: ['FXList'],
  ParticleSystem: ['FXParticleSystem', 'ParticleSystem'],
  ObjectCreationList: ['ObjectCreationList'],
  Weapon: ['Weapon'],
  ModifierList: ['ModifierList'],
  Object: TEMPLATE_KEYWORDS,
};

const toModelFile = (name: string) => `${name.replace(/\.w3d$/i, '')}.w3d`;

export interface ObjectSceneContext extends SceneContext {
  objects: Map<string, Promise<ComposableObject | undefined>>;
  subObjects: Map<string, Promise<readonly string[] | undefined>>;
}

export interface ReadObject {
  schema: SageIniSchema;
  context: ObjectSceneContext;
  object: ComposableObject;
}

export interface ReadClip {
  name: string;
  animation?: W3dAnimation;
  skeleton?: SceneSkeleton;
}

export interface ObjectSceneReaderSources {
  documents: SageIniDocuments;
  index: SageIniIndex;
  locator: EntryLocator | undefined;
  uri: vscode.Uri;
}

export const createObjectSceneReader = ({ documents, index, locator, uri }: ObjectSceneReaderSources) => {
  const tools = createToolRegistry();
  const decoding = createDecodeCache(tools, decodePng);

  const readSceneContext = async (schema: SageIniSchema): Promise<ObjectSceneContext> => {
    const [events, lua, gameData] = await Promise.all(
      ['data/scripts/scriptevents.xml', 'data/scripts/scripts.lua', 'data/ini/gamedata.ini'].map((file) =>
        locator?.read(file, uri),
      ),
    );
    const latin1 = new TextDecoder('latin1');
    const levels = index
      .getNames('ExperienceLevel')
      .flatMap((level) => index.findDefinitions('ExperienceLevel', level, uri).slice(0, 1));
    const levelFiles = new Map(levels.map((level) => [level.uri.toString(), level.uri]));
    const levelLines = new Set(levels.map((level) => `${level.uri.toString()}#${level.line}`));
    const levelDocuments = new Map(
      await Promise.all(
        [...levelFiles].map(
          async ([key, file]) => [parseSageIni(await readWorkspaceLines(file), schema), key] as const,
        ),
      ),
    );

    return {
      sun: readSunDirection(gameData ? latin1.decode(gameData) : ''),
      resolveMacro: (macro) => index.findMacro(macro, uri)?.value,
      objects: new Map(),
      subObjects: new Map(),
      scripts: events && lua ? { events: latin1.decode(events), lua: latin1.decode(lua) } : undefined,
      levelTables: readLevelTables(
        [...levelDocuments.keys()],
        (macro) => index.findMacro(macro, uri)?.value,
        (parsed, block) => levelLines.has(`${levelDocuments.get(parsed)}#${block.startLine}`),
      ),
    };
  };

  const createDefinitionReader = () => {
    const linesOf = createLineCache();

    return async (keyword: string, definition: string, maxLines = MAX_DEFINITION_LINES) => {
      const place = index.findDefinitions(keyword, definition, uri)[0];

      if (!place) {
        return undefined;
      }

      return sliceDefinition(await linesOf(place.uri), place, maxLines);
    };
  };

  const createPreviewedContext = (): PreviewedContext => {
    const readDefinition = createDefinitionReader();
    const findHeader = async (place: { uri: vscode.Uri; line: number }) => {
      const lines = await readWorkspaceLines(place.uri);
      let at = place.line;

      while (at > 0 && !/^[^\s;/]/.test(lines[at] ?? '')) {
        at--;
      }

      const header = /^(\w+)\s+(\S+)/.exec(lines[at] ?? '');

      return header ? [{ keyword: header[1], name: header[2] }] : [];
    };

    return {
      findDefinitionLines: readDefinition,
      padLookup: {
        findUsers: async (namespace, name) =>
          (await Promise.all(index.findReferences(namespace, name, uri).slice(0, 64).map(findHeader))).flat(),
        findObjectLines: (name) => readDefinition('Object', name, MAX_PAD_LINES),
      },
    };
  };

  const isDefined = (keywords: string[]) => (name: string) =>
    keywords.some((keyword) => index.findDefinitions(keyword, name, uri).length > 0);
  const isFxList = isDefined(['FXList']);
  const isParticleSystem = isDefined(['FXParticleSystem', 'ParticleSystem']);

  const readParsed = async (
    schema: SageIniSchema,
    objectName: string,
  ): Promise<{ parsed: SageDocument; scene: ObjectScene } | undefined> => {
    const place = TEMPLATE_KEYWORDS.map((keyword) => index.findDefinitions(keyword, objectName, uri)[0]).find(Boolean);
    const text = place && (await composeEffectiveObject(documents, index, place.uri, place.line));

    if (!text) {
      return undefined;
    }

    const lines = text.split('\n');
    const parsed = parseSageIni(lines, schema);
    const scene = readObjectScene(parsed, schema, isFxList, isParticleSystem, lines);

    return scene && { parsed, scene };
  };

  const readComposable = async (
    schema: SageIniSchema,
    context: ObjectSceneContext,
    objectName: string,
  ): Promise<ComposableObject | undefined> => {
    const read = await readParsed(schema, objectName);

    if (!read) {
      return undefined;
    }
    await completeObjectScene(read.scene, context);
    return { name: read.scene.name, ...read };
  };

  const readComposableOnce = (schema: SageIniSchema, context: ObjectSceneContext, objectName: string) => {
    const key = objectName.toLowerCase();
    let read = context.objects.get(key);

    if (!read) {
      read = readComposable(schema, context, objectName);
      context.objects.set(key, read);
    }
    return read;
  };

  const createSources = (
    schema: SageIniSchema,
    context: ObjectSceneContext,
    isCurrent: () => boolean = () => true,
  ): CompositionSources => {
    const readDefinition = createDefinitionReader();

    return {
      readObject: (objectName) =>
        isCurrent() ? readComposableOnce(schema, context, objectName) : Promise.resolve(undefined),
      resolveMacro: context.resolveMacro,
      readCreationList: (listName) =>
        isCurrent() ? readDefinition('ObjectCreationList', listName) : Promise.resolve(undefined),
      listSubObjects: (model) => {
        const key = model.toLowerCase();
        let listed = context.subObjects.get(key);

        if (!listed) {
          listed = Promise.resolve(locator?.read(toModelFile(model), uri))
            .then((bytes) => (bytes ? listModelSubObjects(bytes) : undefined))
            .catch(() => undefined);
          context.subObjects.set(key, listed);
        }
        return listed;
      },
    };
  };

  const readObject = async (objectName: string): Promise<ReadObject | undefined> => {
    await index.whenReady();

    const schema = await documents.getSchema();
    const read = await readParsed(schema, objectName);

    if (!read) {
      return undefined;
    }

    const context = await readSceneContext(schema);

    await completeObjectScene(read.scene, context, createPreviewedContext());
    return { schema, context, object: { name: read.scene.name, ...read } };
  };

  const listAbilities = (
    schema: SageIniSchema,
    context: ObjectSceneContext,
    parsed: SageDocument,
    scene: ObjectScene,
  ): Promise<AbilityGroup[]> => {
    const readDefinition = createDefinitionReader();

    return listObjectAbilities(parsed, scene, schema, {
      findDefinitionLines: readDefinition,
      isDefined: (kind, definition) => isDefined(ABILITY_KEYWORDS[kind])(definition),
      readObject: async (objectName) => (await readComposableOnce(schema, context, objectName))?.scene,
      listLevels: async () =>
        (await Promise.all(index.getNames('ExperienceLevel').map((level) => readDefinition('ExperienceLevel', level)))).filter(
          (lines): lines is string[] => !!lines,
        ),
      resolveMacro: context.resolveMacro,
      findText: (label) => index.findString(label, uri)?.text,
    });
  };

  const readUnit = (schema: SageIniSchema, context: ObjectSceneContext, parsed: SageDocument): Promise<UnitProfile> => {
    const readDefinition = createDefinitionReader();

    return readObjectUnitProfile(parsed, {
      readDefinition: async (keyword, name) => {
        const lines = await readDefinition(keyword, name);

        return lines && readTopBlocks(parseSageIni(lines, schema), keyword)[0];
      },
      readObject: async (name) => (await readParsed(schema, name))?.parsed,
      resolveMacro: context.resolveMacro,
    });
  };

  const readModel = async (name: string, textures?: TextureLayers, detail?: DetailLevel): Promise<ModelScene | undefined> => {
    const bytes =
      (detail && (await locator?.read(toModelFile(getDetailModel(name, detail)), uri))) ||
      (await locator?.read(toModelFile(name), uri));

    return bytes
      ? buildW3dScene(
          bytes,
          (fileName) => locator!.read(fileName, uri),
          decoding.tools,
          decoding.decodePng,
          textures,
          async (fileName) => !!(await locator!.findUri(fileName, uri)),
        )
      : undefined;
  };

  const readAnimation = async (clipName: string): Promise<ReadClip> => {
    const clip = clipName.slice(clipName.lastIndexOf('.') + 1);
    const bytes = await locator?.read(`${clip}.w3d`, uri);
    const animation = findAnimation(bytes ? parseW3dAnimations(bytes) : [], clipName);

    return {
      name: clipName,
      animation,
      skeleton: animation && (await loadSkeleton(animation.hierarchyName, (fileName) => locator!.read(fileName, uri), tools)),
    };
  };

  return {
    readSceneContext,
    createPreviewedContext,
    createSources,
    readComposableOnce,
    readObject,
    listAbilities,
    readUnit,
    readModel,
    readAnimation,
    isFxList,
    isParticleSystem,
    getDigest: decoding.getDigest,
  };
};

export type ObjectSceneReader = ReturnType<typeof createObjectSceneReader>;
