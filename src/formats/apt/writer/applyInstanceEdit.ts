import { AptReader, parseFrames } from '../aptMovie';
import type { AptMovie } from '../aptMovie';
import { decodeTimeline, encodeTimeline, isSameSlot } from '../aptTimeline';
import type { FrameState, Slot } from '../aptTimeline';
import type { AptEdit, EditResult } from './aptEdit';
import { applyCharacterEdit } from './applyCharacterEdit';
import { applyTimelineEdit } from './applyTimelineEdit';
import type { AptImage } from './aptImage';
import { createRecordCopier } from './copyRecords';
import { getTimelineFields } from './frameItems';
import { l10n } from '../../../core/l10n';

export type InstanceEdit = Extract<
  AptEdit,
  { kind: 'removeInstances' | 'duplicateInstances' | 'groupInstances' }
>;

const readStates = (image: AptImage, movie: AptMovie, timeline: number): FrameState[] => {
  const { countAt, pointerAt } = getTimelineFields(movie, timeline);
  const apt = image.bytes;

  return decodeTimeline(apt, parseFrames(new AptReader(apt), image.u32(countAt), image.u32(pointerAt)));
};

const findInstances = (states: FrameState[], timeline: number, frame: number, depths: number[]): [number, Slot][] => {
  const display = states[frame]?.display;

  if (!display) {
    throw new Error(`#${timeline} has no frame ${frame}`);
  }
  return [...new Set(depths)]
    .sort((a, b) => a - b)
    .map((depth) => {
      const slot = display.get(depth);

      if (!slot) {
        throw new Error(l10n.t('Nothing is at depth {0} on frame {1}', depth, frame));
      }
      return [depth, slot];
    });
};

export const findDepthAbove = (states: FrameState[]): number =>
  states.reduce((top, state) => Math.max(top, ...state.display.keys()), 0) + 1;

const removeTokens = (states: FrameState[], tokens: Set<string>): FrameState[] =>
  states.map((state) => ({
    ...state,
    display: new Map([...state.display].filter(([, slot]) => !tokens.has(slot.token))),
  }));

const writeStates = (image: AptImage, movie: AptMovie, timeline: number, before: FrameState[], after: FrameState[]) => {
  applyTimelineEdit(image, movie, { kind: 'setTimeline', timeline, frames: encodeTimeline(before, after) });
};

export const moveClipDepth = (slot: { clipDepth?: number }, depth: number, moved: Map<number, number>): number | undefined => {
  if (slot.clipDepth === undefined) {
    return undefined;
  }

  const covered = [...moved].filter(([from]) => from > depth && from <= slot.clipDepth!);

  return Math.max(moved.get(depth)!, ...covered.map(([, to]) => to));
};

export const applyInstanceEdit = (image: AptImage, movie: AptMovie, edit: InstanceEdit): EditResult => {
  const states = readStates(image, movie, edit.timeline);
  const picked = findInstances(states, edit.timeline, edit.frame, edit.depths);
  const tokens = new Set(picked.map(([, slot]) => slot.token));

  if (!picked.length) {
    return {};
  }

  switch (edit.kind) {
    case 'removeInstances':
      writeStates(image, movie, edit.timeline, states, removeTokens(states, tokens));
      return {};
    case 'duplicateInstances': {
      const first = findDepthAbove(states);
      const depths = new Map(picked.map(([depth], index) => [depth, first + index]));
      const copier = createRecordCopier(image);
      const clips = new Map<number, number>();
      const copyClips = (list: number) => {
        let copy = clips.get(list);

        if (copy === undefined) {
          copy = copier.copyClipActions(list);
          clips.set(list, copy);
        }
        return copy;
      };
      const [dx, dy] = edit.offset;
      const shown = new Map(edit.characters);
      const next = states.map((state) => {
        const display = new Map(state.display);

        for (const [depth, slot] of state.display) {
          if (tokens.has(slot.token)) {
            const at = picked.find(([, each]) => each.token === slot.token)![0];
            const to = depths.get(at)!;

            display.set(to, {
              ...slot,
              token: `copy@${to}:${slot.token}`,
              character: shown.get(slot.character) ?? slot.character,
              translate: [slot.translate[0] + dx, slot.translate[1] + dy],
              clipDepth: moveClipDepth(slot, depth, depths),
              ...(slot.clipActions ? { clipActions: copyClips(slot.clipActions) } : {}),
            });
          }
        }
        return { ...state, display };
      });

      writeStates(image, movie, edit.timeline, states, next);
      return { depths: [...depths.values()] };
    }
    case 'groupInstances': {
      const span = (token: string) =>
        states.flatMap((state, frame) => ([...state.display.values()].some((slot) => slot.token === token) ? [frame] : []));
      const frames = span(picked[0][1].token);

      for (const [depth, slot] of picked) {
        const same = span(slot.token);
        const isStill = same.every((frame) => isSameSlot(states[frame].display.get(depth), slot));

        if (same.join() !== frames.join() || !isStill) {
          throw new Error(
            l10n.t('Only items that are on the same frames and do not change on them can be grouped, as a group cannot keep their animation'),
          );
        }
      }

      const id = applyCharacterEdit(image, movie, { kind: 'addCharacter', type: 'sprite' }).character!;
      const [x, y] = edit.translate;
      const inside: FrameState = {
        display: new Map(
          picked.map(([depth, slot]) => [depth, { ...slot, translate: [slot.translate[0] - x, slot.translate[1] - y] as [number, number] }]),
        ),
        kept: [],
        labels: [],
      };
      const withSprite = { ...movie, characters: [...movie.characters] };

      withSprite.characters[id] = {
        id,
        offset: image.u32(image.u32(movie.record.offset + 24) + id * 4),
        type: 'sprite',
        frameCount: 1,
        framesOffset: 0,
      };
      writeStates(image, withSprite, id, [], [inside]);

      const depth = picked[picked.length - 1][0];
      const next = removeTokens(states, tokens).map((state, frame) => {
        if (frames.includes(frame)) {
          state.display.set(depth, { token: 'group', character: id, matrix: [1, 0, 0, 1], translate: [x, y] });
        }
        return state;
      });

      writeStates(image, movie, edit.timeline, states, next);
      return { character: id, depths: [depth] };
    }
  }
};
