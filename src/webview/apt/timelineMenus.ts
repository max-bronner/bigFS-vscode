import type { TimelineOperation } from '../../formats/apt/aptTimelineEdits';
import type { MenuEntry } from '../shared/popupMenu';
import { l10n } from '../../core/l10n';

export type TimelineForm = 'tween' | 'formula' | 'script' | 'insert' | 'retime';

export interface TimelineMenuContext {
  from: number;
  to: number;
  depth?: number;
  frameCount: number;
  isPlacedAtDepth: boolean;
  copiedFrom?: string;
  nearestPlaced?: number;
  run: (operation: TimelineOperation) => void;
  openForm: (form: TimelineForm) => void;
  copyMotion: () => void;
  pasteMotion: (mirror: 'x' | 'y' | undefined) => void;
}

export interface TimelineMenus {
  frames: MenuEntry[];
  motion: MenuEntry[];
  placement: MenuEntry[];
}

export const buildTimelineMenus = (context: TimelineMenuContext): TimelineMenus => {
  const { from, to, depth, frameCount, isPlacedAtDepth, copiedFrom, nearestPlaced, run } =
    context;
  const hasDepth = depth !== undefined;
  const paste = (label: string, mirror: 'x' | 'y' | undefined, how: string): MenuEntry => ({
    label,
    title: copiedFrom
      ? l10n.t('Play the motion of {0} here from frame {1}{2}', copiedFrom, from, how)
      : l10n.t('Copy a motion first'),
    enabled: isPlacedAtDepth && !!copiedFrom,
    run: () => context.pasteMotion(mirror),
  });

  return {
    frames: [
      {
        label: l10n.t('Insert Frames…'),
        title: l10n.t('Insert frames after the range, holding its last frame'),
        run: () => context.openForm('insert'),
      },
      {
        label: l10n.t('Delete Frames'),
        title: l10n.t('Delete the frames, with their scripts and labels'),
        enabled: to - from + 1 < frameCount,
        run: () => run({ op: 'delete', from, to }),
      },
      {
        label: l10n.t('Duplicate Frames'),
        title: l10n.t('Copy the frames after the range'),
        run: () => run({ op: 'duplicate', from, to }),
      },
      {
        label: l10n.t('Reverse'),
        title: l10n.t('Play the range backwards'),
        enabled: to > from,
        run: () => run({ op: 'reverse', from, to }),
      },
      {
        label: l10n.t('Retime…'),
        title: l10n.t('Stretch or squeeze the range to a number of frames, interpolating motion'),
        run: () => context.openForm('retime'),
      },
    ],
    motion: [
      {
        label: l10n.t('Tween…'),
        title: l10n.t('Move, scale, turn or fade from the pose at the first frame to an end pose'),
        enabled: isPlacedAtDepth,
        run: () => context.openForm('tween'),
      },
      {
        label: l10n.t('Formula…'),
        title: l10n.t('Set properties by formulas of the frame'),
        enabled: isPlacedAtDepth,
        run: () => context.openForm('formula'),
      },
      'separator',
      {
        label: l10n.t('Copy Motion'),
        title: l10n.t('Remember how this depth moves over the range, relative to its first frame'),
        enabled: isPlacedAtDepth && to > from,
        run: context.copyMotion,
      },
      paste(l10n.t('Paste Motion'), undefined, ''),
      paste(l10n.t('Paste Mirrored ↔'), 'x', l10n.t(', mirrored left to right')),
      paste(l10n.t('Paste Mirrored ↕'), 'y', l10n.t(', mirrored top to bottom')),
    ],
    placement: [
      {
        label: l10n.t('Show'),
        title: l10n.t('Show it for the range as it is in frame {0}, fully opaque', nearestPlaced ?? '?'),
        enabled: hasDepth && (nearestPlaced !== undefined || isPlacedAtDepth),
        run: () => run({ op: 'show', depth: depth!, from, to, like: nearestPlaced ?? from }),
      },
      {
        label: l10n.t('Fade Out'),
        title: l10n.t('Alpha 0 for the range; the instance stays, so its own animation goes on'),
        enabled: hasDepth,
        run: () => run({ op: 'hide', depth: depth!, from, to, how: 'alpha' }),
      },
      {
        label: l10n.t('Remove'),
        title: l10n.t('Take it off the stage for the range; it is placed again afterwards'),
        enabled: hasDepth,
        run: () => run({ op: 'hide', depth: depth!, from, to, how: 'remove' }),
      },
    ],
  };
};

export const buildTimelineContextMenu = (
  menus: TimelineMenus,
  openScript: () => void,
): MenuEntry[] => [
  { heading: l10n.t('Frames') },
  ...menus.frames,
  'separator',
  { heading: l10n.t('Motion') },
  ...menus.motion,
  'separator',
  { heading: l10n.t('Placement') },
  ...menus.placement,
  'separator',
  {
    label: l10n.t('Motion Script…'),
    title: l10n.t('The whole timeline as a few lines, like a CSS animation: edit and run it'),
    run: openScript,
  },
];
