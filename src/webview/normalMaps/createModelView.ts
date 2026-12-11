import type { RgbaImage } from '../../formats/texture/textureTools';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { createPreviewSettings } from '../shared/createPreviewSettings';
import { element } from '../shared/element';
import { createViewer } from '../shared/viewer/createViewer';
import type { Viewer } from '../shared/viewer/createViewer';
import { getLightAt } from './getLightAt';
import type { NormalMapModelMessage } from './protocol';

export interface ModelView {
  element: HTMLElement;
  showModel(message: NormalMapModelMessage): void;
  showNotice(text: string): void;
  setResult(image: RgbaImage | undefined): void;
  setLight(light: Vec3): void;
}

export const createModelView = (onLightMoved: (light: Vec3) => void): ModelView => {
  const root = element('div', undefined, 'model-view');
  const notice = element('p', undefined, 'model-notice');
  const holder = element('div', undefined, 'model-holder');
  let viewer: Viewer | undefined;
  let result: RgbaImage | undefined;
  let stem: string | undefined;
  let light: Vec3 = [-0.45, 0.55, 0.7];

  root.append(holder, notice);
  notice.hidden = true;

  const getViewer = () => {
    if (!viewer) {
      viewer = createViewer(holder, { onPickClip: () => undefined, settings: createPreviewSettings(undefined, () => undefined) });
      viewer.setLight(light);
    }
    return viewer;
  };

  root.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.shiftKey || !viewer || event.target !== viewer.canvas) {
        return;
      }
      event.stopPropagation();
      const canvas = viewer.canvas;
      const move = (at: PointerEvent) => {
        light = getLightAt(at.clientX, at.clientY, canvas.getBoundingClientRect());
        viewer?.setLight(light);
        onLightMoved(light);
      };
      const end = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
      };

      move(event);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
    },
    true,
  );

  const showNotice = (text: string) => {
    notice.textContent = text;
    notice.hidden = !text;
  };

  return {
    element: root,
    showModel: (message) => {
      const shown = getViewer();

      if (stem && stem !== message.stem) {
        shown.overrideTexture(stem, undefined);
      }
      stem = message.stem;
      shown.setModel(message.scene, true);
      if (result) {
        shown.overrideTexture(stem, result);
      }
    },
    showNotice,
    setResult: (image) => {
      result = image;
      if (viewer && stem) {
        viewer.overrideTexture(stem, image);
      }
    },
    setLight: (next) => {
      light = next;
      viewer?.setLight(next);
    },
  };
};
