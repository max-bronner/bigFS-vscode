import { createEmitterPlayer } from '../../formats/w3d/w3dEmitterPlayer';
import type { EmitterPlacement, EmitterPlayer } from '../../formats/w3d/w3dEmitterPlayer';
import type { SceneEmitter } from '../../formats/w3d/w3dSceneEmitters';
import { rotateVector } from '../../core/rigidTransform';
import { poseAt } from '../../formats/w3d/w3dPose';
import type { BoneTransform } from '../../formats/w3d/w3dPose';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import { createParticleRenderer } from '../shared/createParticleRenderer';
import type { ParticleRenderer } from '../shared/createParticleRenderer';
import type { Viewer } from '../shared/viewer/createViewer';

const STEP_HZ = 30;

const toDataUri = ({ width, height, pixels }: SceneTexture): string | null => {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');

  canvas.width = width;
  canvas.height = height;
  if (!context) {
    return null;
  }
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer.slice(pixels.byteOffset, pixels.byteOffset + pixels.byteLength) as ArrayBuffer), width, height), 0, 0);
  return canvas.toDataURL();
};

export interface EmitterLayer {
  show(model: ModelScene | undefined): void;
}

export const createEmitterLayer = (viewer: Viewer): EmitterLayer => {
  let player: EmitterPlayer | undefined;
  let emitters: readonly SceneEmitter[] = [];
  let rest: BoneTransform[] | undefined;
  let skeletonShown: ModelScene['skeleton'];
  const renderer: ParticleRenderer | undefined =
    viewer.gl && createParticleRenderer(viewer.gl, viewer.canvas, (name) => player?.definitions.get(name), () => viewer.refreshMaterials());

  const place = (index: number): EmitterPlacement => {
    const bone = emitters[index]?.bone;
    const transform =
      bone === undefined ? undefined : viewer.getPose()?.world[bone] ?? rest?.[bone];

    return transform
      ? { origin: transform.t, turn: (vector) => rotateVector(transform.q, vector) }
      : { origin: [0, 0, 0], turn: (vector) => vector };
  };
  const stepTo = (time: number) => player?.stepTo(time, place);

  viewer.addLayer({
    isIdle: () => !player,
    onAdvance: stepTo,
    onSeek: stepTo,
    onRestart: () => player?.restart(),
    draw: ({ matrix, basis }) => {
      if (!player || !renderer) {
        return;
      }
      const between = viewer.getTime() * STEP_HZ - player.frame;

      renderer.draw(player.systems, matrix, basis, viewer.isPlaying() ? Math.max(0, Math.min(1, between)) : 1);
    },
  });

  return {
    show: (model) => {
      emitters = model?.emitters ?? [];
      skeletonShown = model?.skeleton;
      rest = skeletonShown && emitters.some((scene) => scene.bone !== undefined) ? poseAt(skeletonShown).world : undefined;
      player = emitters.length ? createEmitterPlayer(emitters.map((scene) => scene.emitter)) : undefined;
      if (!player || !renderer) {
        return;
      }
      renderer.loadTextures(
        Object.fromEntries(
          emitters.flatMap((scene) => {
            const uri = scene.texture && toDataUri(scene.texture);

            return uri ? [[scene.emitter.textureName.toLowerCase(), uri] as const] : [];
          }),
        ),
      );
    },
  };
};
