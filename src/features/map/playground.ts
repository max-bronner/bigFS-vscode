import { describeError } from '../../core/errors';
import type { FxListDef } from '../../formats/particles/particleIni';
import type { ParticleDef } from '../../formats/particles/particleDef';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import { createSceneSender } from '../../formats/w3d/w3dSceneTransfer';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import { PLAYER_COLOR_INI, parsePlayerColours } from '../../formats/w3d/w3dHouseColour';
import type { AbilityGroup } from '../../game/objects/objectAbilities';
import { MAX_CONDITIONS, toConditionsKey } from '../../game/objects/conditionsKey';
import { composeObject } from '../../game/objects/objectComposition';
import type { ObjectComposition } from '../../game/objects/objectComposition';
import type { ObjectScene } from '../../game/objects/objectScene';
import type { UnitProfile } from '../../game/objects/unitProfile';
import type { EffectLibrary } from '../../services/effectLibrary';
import type { ObjectSceneReader, ReadClip } from '../../services/ini/objectSceneReader';
import type { FromMapPage, MapToPage, PlaygroundRequest } from '../../webview/map/protocol';
import { l10n } from '../../core/l10n';

export interface PlaygroundObject {
  scene: ObjectScene;
  compose(conditions: readonly string[], shared?: readonly string[]): Promise<ObjectComposition>;
  listAbilities(): Promise<AbilityGroup[]>;
  readUnit(): Promise<UnitProfile>;
}

export interface PlaygroundEffects {
  systems: Record<string, ParticleDef>;
  fxLists: Record<string, FxListDef>;
  textures: Record<string, string | null>;
}

export interface PlaygroundSources {
  readObject(name: string): Promise<PlaygroundObject | undefined>;
  collectEffects(effects: readonly { name: string; list: boolean }[]): Promise<PlaygroundEffects>;
  readModel(name: string, textures?: TextureLayers): Promise<ModelScene | undefined>;
  readAnimation(name: string): Promise<ReadClip>;
  readFile(path: string): Promise<Uint8Array | undefined>;
  getDigest(texture: SceneTexture): string;
  getRevision?(): number | undefined;
}

export type PlaygroundPageRequest = Extract<
  FromMapPage,
  {
    kind:
      | 'loadPlaygroundObject'
      | 'composePlayground'
      | 'loadPlaygroundModel'
      | 'loadPlaygroundClip'
      | 'loadPlaygroundEffects'
      | 'loadPlaygroundColours';
  }
>;

const MAX_EFFECT_NAMES = 64;
const MAX_EFFECT_REFERENCES = 512;

const listSceneEffects = (scene: ObjectScene) => [
  ...scene.fx.map(({ name, isSystem }) => ({ name, list: !isSystem })),
  ...scene.states.flatMap((state) => [
    ...state.fx.map((name) => ({ name, list: true })),
    ...(state.fxEvents ?? []).map(({ name }) => ({ name, list: true })),
    ...state.particles.map(({ system }) => ({ name: system, list: false })),
  ]),
];

export const isPlaygroundPageRequest = (message: FromMapPage): message is PlaygroundPageRequest =>
  [
    'loadPlaygroundObject',
    'composePlayground',
    'loadPlaygroundModel',
    'loadPlaygroundClip',
    'loadPlaygroundEffects',
    'loadPlaygroundColours',
  ].includes(
    message?.kind,
  );

export const createPlaygroundHost = (sources: PlaygroundSources, post: (message: MapToPage) => unknown) => {
  const objects = new Map<string, Promise<PlaygroundObject | undefined>>();
  const sender = createSceneSender(sources.getDigest);
  const sentEffects = new Set<string>();
  let readRevision = sources.getRevision?.();
  let forgetCount = 0;

  const forgetIfChanged = async (send: typeof post) => {
    const revision = sources.getRevision?.();

    if (revision === readRevision) {
      return;
    }
    readRevision = revision;
    objects.clear();
    sentEffects.clear();
    sender.reset();
    forgetCount++;
    await send({ kind: 'forgetPlayground' });
  };

  const readObject = (name: string) => {
    const key = name.toLowerCase();
    let read = objects.get(key);

    if (!read) {
      read = sources.readObject(name).catch(() => undefined);
      objects.set(key, read);
    }
    return read;
  };

  const sendEffects = async (names: readonly { name: string; list: boolean }[], send: typeof post) => {
    const unsent = names.filter(({ name }) => !sentEffects.has(name.toLowerCase())).slice(0, MAX_EFFECT_REFERENCES);

    if (!unsent.length) {
      return;
    }
    unsent.forEach(({ name }) => sentEffects.add(name.toLowerCase()));
    await send({ kind: 'playgroundEffects', ...(await sources.collectEffects(unsent)) });
  };

  const receive = async (message: PlaygroundPageRequest, sendTo = post): Promise<void> => {
    const forgetting = forgetIfChanged(sendTo);
    const asked = forgetCount;

    await forgetting;
    const send = async (reply: MapToPage) => {
      if (asked === forgetCount) {
        await sendTo(reply);
      }
    };

    switch (message.kind) {
      case 'loadPlaygroundObject': {
        const template = String(message.template);
        const object = await readObject(template);

        if (!object) {
          await send({ kind: 'playgroundObject', template, reason: l10n.t('not declared as an object in any INI file read') });
          return;
        }
        const unit = await object.readUnit().catch(() => undefined);

        await send({ kind: 'playgroundObject', template, scene: object.scene, unit });
        await sendEffects(listSceneEffects(object.scene), send);

        const groups = await object.listAbilities().catch(() => []);

        await sendEffects(
          groups.flatMap(({ abilities }) =>
            abilities.flatMap((ability) => ability.effects.map(({ kind, name }) => ({ name, list: kind === 'fxList' }))),
          ),
          send,
        );
        await send({ kind: 'playgroundAbilities', template, groups });
        return;
      }
      case 'composePlayground': {
        const template = String(message.template);
        const conditions = (Array.isArray(message.conditions) ? message.conditions : []).slice(0, MAX_CONDITIONS).map(String);
        const shared = (Array.isArray(message.shared) ? message.shared : []).slice(0, MAX_CONDITIONS).map(String);
        const object = await readObject(template);
        const composition = object
          ? await object.compose(conditions, shared).catch(
              (error: unknown): ObjectComposition => ({
                parts: [],
                notes: [l10n.t('The composition could not be read: {0}', describeError(error))],
              }),
            )
          : { parts: [], notes: [l10n.t('not declared as an object')] };

        await send({
          kind: 'playgroundComposition',
          template,
          conditions: toConditionsKey(conditions),
          shared: toConditionsKey(shared),
          composition,
        });
        await sendEffects(
          composition.parts.flatMap((part) => part.effects ?? []).map(({ kind, name }) => ({ name, list: kind === 'fxList' })),
          send,
        );
        return;
      }
      case 'loadPlaygroundModel': {
        const reply = { kind: 'playgroundModel', name: String(message.name), textures: message.textures } as const;

        try {
          const built = await sources.readModel(reply.name, message.textures);

          if (!built) {
            await send(reply);
            return;
          }

          const { scene, startsOver } = sender.send(built);

          if (startsOver) {
            await send({ kind: 'forgetPlaygroundTextures' });
          }
          await send({ ...reply, scene });
        } catch (error) {
          await send({ ...reply, error: describeError(error) });
        }
        return;
      }
      case 'loadPlaygroundClip': {
        const name = String(message.name);
        const read = await sources.readAnimation(name).catch((): ReadClip => ({ name }));

        await send({ kind: 'playgroundClip', name, animation: read.animation, skeleton: read.skeleton });
        return;
      }
      case 'loadPlaygroundColours': {
        const bytes = await sources.readFile(PLAYER_COLOR_INI).catch(() => undefined);

        await send({
          kind: 'playgroundColours',
          colours: bytes ? parsePlayerColours(new TextDecoder('windows-1252').decode(bytes)) : [],
        });
        return;
      }
      case 'loadPlaygroundEffects':
        await sendEffects(
          (Array.isArray(message.effects) ? message.effects : [])
            .slice(0, MAX_EFFECT_NAMES)
            .map(({ name, list }) => ({ name: String(name), list: !!list })),
          send,
        );
        return;
    }
  };

  return { receive };
};

export const createReaderSources = (
  reader: ObjectSceneReader,
  library: EffectLibrary,
  readFile: (path: string) => Promise<Uint8Array | undefined>,
  getRevision?: () => number | undefined,
  readOwnIni?: () => Promise<string | undefined>,
): PlaygroundSources => ({
  readObject: async (name) => {
    const read = await reader.readObject(name);

    if (!read) {
      return undefined;
    }

    const { schema, context, object } = read;

    return {
      scene: object.scene,
      compose: (conditions, shared) =>
        composeObject(object, reader.createSources(schema, context), conditions, {}, {}, shared, { includesPlacedBody: true }),
      listAbilities: () => reader.listAbilities(schema, context, object.parsed, object.scene),
      readUnit: () => reader.readUnit(schema, context, object.parsed),
    };
  },
  collectEffects: async (effects) => {
    const { systems, fxLists, textures } = await library.collect([], [...effects], (await readOwnIni?.()) ?? '', MAX_EFFECT_REFERENCES);

    return { systems, fxLists, textures };
  },
  readModel: (name, textures) => reader.readModel(name, textures),
  readAnimation: (name) => reader.readAnimation(name),
  readFile,
  getDigest: reader.getDigest,
  getRevision,
});

const MAX_HELD_REQUESTS = 8;

export const createPlaygroundRequests = <Page extends object>() => {
  const held = new Map<string, PlaygroundRequest[]>();
  const shown = new WeakSet<Page>();

  return {
    route(map: string, request: PlaygroundRequest, pages: Iterable<Page>): Page | undefined {
      for (const page of pages) {
        if (shown.has(page)) {
          return page;
        }
      }

      const requests = held.get(map) ?? [];

      held.set(map, [...requests, request].slice(-MAX_HELD_REQUESTS));
      return undefined;
    },
    take(map: string, page: Page): PlaygroundRequest[] | undefined {
      const requests = held.get(map);

      shown.add(page);
      held.delete(map);
      return requests;
    },
  };
};
