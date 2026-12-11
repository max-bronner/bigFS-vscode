import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import type { ForeignClip } from '../../formats/w3d/w3dModelFinder';
import type { SceneSkeleton } from '../../formats/w3d/w3dScene';
import { l10n } from '../../core/l10n';
import type { PreviewSettings } from '../shared/createPreviewSettings';
import { createViewer } from '../shared/viewer/createViewer';
import type { Viewer, ViewerState } from '../shared/viewer/createViewer';
import type { ClipChoice } from '../shared/viewer/createClipPicker';
import { createCompareLink, getOtherSide } from './createCompareLink';
import type { CompareLink } from './createCompareLink';
import { listFileClips } from './listFileClips';
import type { ComparedSide, ModelMessage } from './protocol';

const OWN = '#own';
const PARTS_HINT = l10n.t('A .w3d alone knows only its own HIDDEN flags; the object preview shows what the game hides from the INI.');

export interface ModelCompare {
  link: CompareLink<ViewerState>;
  show(side: ComparedSide, message: ModelMessage): void;
  setAnimations(side: ComparedSide, own: string[], foreign: ForeignClip[]): void;
  play(side: ComparedSide, message: { file: string; animation: W3dAnimation; skeleton?: SceneSkeleton }): void;
  showClipError(side: ComparedSide, file: string, text: string): void;
}

interface ModelSide {
  viewer: Viewer;
  message?: ModelMessage;
  clip?: string;
  thisFile: ClipChoice[];
}

export const createModelCompare = (
  roots: Readonly<Record<ComparedSide, HTMLElement>>,
  settings: PreviewSettings,
  post: (side: ComparedSide, file: string) => void,
  onLockChange: (isLocked: boolean) => void,
): ModelCompare => {
  let keySide: ComparedSide = 'original';

  const requestClip = (name: ComparedSide, id: string | undefined) => {
    const side = sides[name];

    side.clip = id;
    side.viewer.showClipChoice(id);
    if (!id) {
      side.viewer.clearClip();
      link.follow(name, ['clock']);
    } else if (id === OWN) {
      if (side.message?.animation) {
        side.viewer.playClip({ id, animation: side.message.animation, skeleton: side.message.animationSkeleton });
        link.follow(name, ['clock']);
      }
    } else if (side.message) {
      side.viewer.showStatus(l10n.t('Loading {0}…', id));
      post(name, id);
    }
  };

  const createSide = (name: ComparedSide): ModelSide => {
    const root = roots[name];
    const viewer = createViewer(root, {
      onPickClip: (id) => {
        requestClip(name, id);
        link.pickClip(name, id);
      },
      onPickBindPose: () => {
        sides[name].clip = undefined;
        link.pickClip(name, undefined);
        link.follow(name, ['clock']);
      },
      isKeyTarget: () => keySide === name,
      partsHint: PARTS_HINT,
      settings,
    });

    root.addEventListener('pointerenter', () => (keySide = name));
    root.addEventListener('pointerdown', () => (keySide = name));
    viewer.onInput((part) => link.follow(name, [part]));
    return { viewer, thisFile: [] };
  };

  const sides: Record<ComparedSide, ModelSide> = {
    original: createSide('original'),
    changed: createSide('changed'),
  };
  const toLinked = (name: ComparedSide) => ({
    getState: () => sides[name].viewer.getState(),
    setState: (state: Partial<ViewerState>) => sides[name].viewer.setState(state),
    getClip: () => sides[name].clip,
    showClip: (id: string | undefined) => requestClip(name, id),
  });
  const link = createCompareLink<ViewerState>(
    { original: toLinked('original'), changed: toLinked('changed') },
    onLockChange,
  );

  return {
    link,
    show: (name, message) => {
      const side = sides[name];

      side.message = message;
      side.viewer.setModel(message, true);
      side.thisFile =
        message.animation && message.skeleton
          ? [{ id: OWN, label: l10n.t('{0} (this file)', message.animation.name) }]
          : [];
      side.viewer.setClips({ own: side.thisFile });
      side.viewer.showStatus(
        [
          message.shownOn ? l10n.t('Shown on {0}', message.shownOn) : '',
          message.missing.length ? l10n.t('Not found: {0}', message.missing.join(', ')) : '',
        ].filter(Boolean).join(' · '),
      );

      const clip = side.clip ?? (side.thisFile.length ? OWN : undefined);

      if (clip) {
        requestClip(name, clip);
      }
      if (sides[getOtherSide(name)].message) {
        link.align();
      }
    },
    setAnimations: (name, own, foreign) => {
      const side = sides[name];

      side.viewer.setClips(listFileClips(side.thisFile, own, foreign));
      side.viewer.showClipChoice(side.clip);
    },
    play: (name, { file, animation, skeleton }) => {
      const side = sides[name];

      if (side.message?.skeleton && file === side.clip) {
        side.viewer.playClip({ id: file, animation, skeleton });
        side.viewer.showStatus('');
        link.follow(name, ['clock']);
      }
    },
    showClipError: (name, file, text) => {
      const side = sides[name];

      if (file === side.clip) {
        side.viewer.clearClip();
        side.viewer.showStatus(text);
      }
    },
  };
};
