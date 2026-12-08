import { describeError } from '../../core/errors';
import type { ToolBox } from '../../core/toolRegistry';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { bakeStaticModel } from '../../formats/w3d/bakeStaticModel';
import { findAnimation, parseW3dAnimations } from '../../formats/w3d/w3dAnimation';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import type { MapFile } from '../../formats/map/mapFile';
import type { DecodePng } from '../../formats/w3d/w3dSceneDraws';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import type { SceneSender } from '../../formats/w3d/w3dSceneTransfer';
import { readPlacedDraws, type IdleAnimation, type StandingParticles } from '../../game/objects/placedObjectDraws';
import { poseAt } from '../../formats/w3d/w3dPose';
import { getStartFrame, listMovingBones, parseAnimationMode } from '../../game/terrain/ambientMotion';
import type { IdlePlayback, ObjectModelMessage, ParticleOrigin } from '../../webview/map/protocol';
import { l10n } from '../../core/l10n';

export interface ObjectModelSources {
  readObject(name: string): Promise<string[] | undefined>;
  findOtherKind(name: string): 'road' | 'terrain' | undefined;
  readFile(path: string): Promise<Uint8Array | undefined>;
  getSchema(): Promise<SageIniSchema>;
  tools: ToolBox;
  decodePng?: DecodePng;
  isSnowy?(): boolean;
}

export const isSnowyMap = (map: Pick<MapFile, 'worldInfo'>): boolean =>
  !!map.worldInfo?.entries.some(
    ({ key, value }) => key.toLowerCase() === 'weather' && value.type === 'int' && value.value === 1,
  );

export interface TemplateModel {
  scenes?: ModelScene[];
  reason?: string;
  anchor?: [number, number];
  sways?: boolean;
  idle?: IdlePlayback;
  particles?: ParticleOrigin[];
  notes: string[];
}

const toModelFile = (name: string) => `${name.replace(/\.w3d$/i, '')}.w3d`;

export const resolveTemplateModel = async (name: string, sources: ObjectModelSources): Promise<TemplateModel> => {
  const lines = await sources.readObject(name);

  if (!lines) {
    const other = sources.findOtherKind(name);

    return {
      reason:
        other === 'road'
          ? l10n.t('declared as a road, not an object')
          : other === 'terrain'
            ? l10n.t('declared as a terrain type, not an object')
            : l10n.t('not declared in any INI file read'),
      notes: [],
    };
  }

  const parsed = parseSageIni(lines, await sources.getSchema());
  const block = parsed.blocks[0];

  if (!block) {
    return { reason: l10n.t('its definition does not parse'), notes: [] };
  }

  const draws = readPlacedDraws(parsed, block);

  if (!draws.body) {
    return { reason: draws.reason, anchor: draws.anchor, ...(draws.particles && { particles: placeParticles(draws.particles, undefined) }), notes: [] };
  }

  const scenes: ModelScene[] = [];
  const notes: string[] = [];
  const isSnowy = !!sources.isSnowy?.();
  const models: { model: string; layers: TextureLayers }[] = [
    { model: draws.body, layers: isSnowy && draws.snowTextures ? [draws.snowTextures] : [] },
    ...draws.beside.map((beside) => ({
      model: beside.model,
      layers: isSnowy && beside.snowTexture ? [[{ to: beside.snowTexture }]] : [],
    })),
  ];

  for (const [at, { model, layers }] of models.entries()) {
    const file = toModelFile(model);
    let failure: string | undefined;

    try {
      const bytes = await sources.readFile(file);

      if (bytes) {
        scenes.push(await buildW3dScene(bytes, (path) => sources.readFile(path), sources.tools, sources.decodePng, layers));
      } else {
        failure = l10n.t('{0} is not in the load order', file);
      }
    } catch (error) {
      failure = `${file}: ${describeError(error)}`;
    }
    if (failure && at === 0) {
      return { reason: failure, anchor: draws.anchor, ...(draws.particles && { particles: placeParticles(draws.particles, undefined) }), notes };
    }
    if (failure) {
      notes.push(failure);
    }
  }
  const idle = draws.animation && (await readIdlePlayback(draws.animation, scenes[0], sources).catch(() => undefined));

  return {
    scenes,
    anchor: draws.anchor,
    sways: !!draws.sways && !draws.isTainted,
    idle,
    ...(draws.particles && { particles: placeParticles(draws.particles, scenes[0]) }),
    notes,
  };
};

const placeParticles = (particles: readonly StandingParticles[], body: ModelScene | undefined): ParticleOrigin[] => {
  const skeleton = body?.skeleton;
  const pose = skeleton && poseAt(skeleton);

  return particles.map(({ bone, system }) => {
    const at = bone && skeleton ? skeleton.names.findIndex((name) => name.toLowerCase() === bone.toLowerCase()) : -1;
    const t = at >= 0 ? pose?.world[at]?.t : undefined;

    return { system, origin: t ? [t[0], t[1], t[2]] : [0, 0, 0] };
  });
};

const readIdlePlayback = async (
  idle: IdleAnimation,
  body: ModelScene | undefined,
  sources: ObjectModelSources,
): Promise<IdlePlayback | undefined> => {
  const skeleton = body?.skeleton;
  const mode = parseAnimationMode(idle.mode) ?? 'LOOP';

  if (!skeleton || mode === 'MANUAL') {
    return undefined;
  }

  const clip = idle.name.slice(idle.name.lastIndexOf('.') + 1);
  const bytes = await sources.readFile(toModelFile(clip));
  const animation = bytes && findAnimation(parseW3dAnimations(bytes), idle.name);

  if (!animation || animation.frameCount < 2) {
    return undefined;
  }

  const moving = listMovingBones(skeleton.parents, animation.channels.map((channel) => channel.pivot));
  const movesMesh = body.meshes.some(
    (mesh) =>
      (mesh.bone !== undefined && moving[mesh.bone]) ||
      (!!mesh.local && [...mesh.local.bones].some((bone) => moving[bone])),
  );

  return movesMesh ? { animation, skeleton, mode, start: getStartFrame(mode, idle, animation.frameCount) } : undefined;
};

export const sendObjectModels = async (
  names: readonly string[],
  sources: ObjectModelSources,
  sender: SceneSender,
  post: (message: ObjectModelMessage | { kind: 'forgetObjectTextures' }) => unknown,
): Promise<void> => {
  for (const name of names) {
    let message: ObjectModelMessage;

    try {
      const resolved = await resolveTemplateModel(name, sources);

      if (resolved.scenes) {
        const { scene, startsOver } = sender.send(bakeStaticModel(resolved.scenes, { withBones: !!resolved.idle }));

        if (startsOver) {
          await post({ kind: 'forgetObjectTextures' });
        }
        message = {
          kind: 'objectModel',
          template: name,
          model: scene,
          anchor: resolved.anchor,
          sways: resolved.sways,
          idle: resolved.idle,
          ...(resolved.particles && { particles: resolved.particles }),
          notes: resolved.notes,
        };
      } else {
        message = {
          kind: 'objectModel',
          template: name,
          anchor: resolved.anchor,
          ...(resolved.particles && { particles: resolved.particles }),
          reason: resolved.reason ?? l10n.t('it draws nothing'),
          notes: resolved.notes,
        };
      }
    } catch (error) {
      message = { kind: 'objectModel', template: name, reason: describeError(error), notes: [] };
    }
    await post(message);
  }
};
