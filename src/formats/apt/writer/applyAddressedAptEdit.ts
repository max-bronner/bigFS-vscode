import { getPose, withPose } from '../aptPose';
import { parseAptMovie, parseConst, parseSpriteFrames } from '../aptMovie';
import type { AptMovie, Frame, FrameItem } from '../aptMovie';
import { decodeTimeline } from '../aptTimeline';
import { MotionScriptError, parseMotionScript } from '../motionScript';
import { applyAptEdit } from './applyAptEdit';
import type { AptEdit, PlacementChange } from './aptEdit';
import type { AptImage } from './aptImage';
import { changeConstItem } from './changeConstItem';

export type AddressedAptEdit =
  | { kind: 'setText'; character: number; text?: string; variable?: string }
  | {
      kind: 'setPlacement';
      timeline: number;
      frame: number;
      depth: number;
      character?: number;
      x?: number;
      y?: number;
      scaleX?: number;
      scaleY?: number;
      rotation?: number;
      alpha?: number;
      name?: string;
    }
  | { kind: 'placeObject'; timeline: number; frame: number; depth: number; character: number; x?: number; y?: number; name?: string }
  | { kind: 'removeObject'; timeline: number; frame: number; depth: number }
  | { kind: 'setButtonRecord'; button: number; record: number; character?: number; x?: number; y?: number }
  | { kind: 'addFrameLabel'; timeline: number; frame: number; label: string }
  | { kind: 'renameFrameLabel'; timeline: number; label: string; to: string }
  | { kind: 'removeFrameLabel'; timeline: number; label: string }
  | { kind: 'motion'; timeline: number; script: string }
  | { kind: 'setConstant'; index: number; value: string | number };

export interface AddressedEditResult {
  constBytes: Uint8Array;
  notes: string[];
}

export class AddressedEditError extends Error {}

const isLatin1 = (text: string): boolean => [...text].every((char) => char.charCodeAt(0) <= 0xff);

const refuse = (message: string): never => {
  throw new AddressedEditError(message);
};

const readTimeline = (apt: Uint8Array, movie: AptMovie, timeline: number): Frame[] => {
  const owner = movie.characters[timeline];

  if (owner?.type === 'movie') {
    return movie.frames;
  }
  if (owner?.type === 'sprite') {
    return parseSpriteFrames(apt, owner);
  }
  return refuse(`#${timeline} has no timeline: give 0 for the movie or the id of a sprite.`);
};

const checkFrame = (frames: Frame[], timeline: number, frame: number) => {
  if (frame < 0 || frame >= frames.length) {
    refuse(`Timeline #${timeline} has frames 0 to ${frames.length - 1}, not ${frame}.`);
  }
};

const checkCharacter = (movie: AptMovie, id: number) => {
  if (!movie.characters[id] || id === 0) {
    refuse(`#${id} is no character of this movie, which has ids 1 to ${movie.characters.length - 1}.`);
  }
};

const listPlacedFrames = (frames: Frame[], depth: number, isWanted: (item: Extract<FrameItem, { type: 'placeObject' }>) => boolean = () => true): number[] =>
  frames.flatMap((frame, at) => (frame.items.some((item) => item.type === 'placeObject' && item.depth === depth && isWanted(item)) ? [at] : []));

const formatFrames = (frames: number[]): string => `${frames.slice(0, 8).join(', ')}${frames.length > 8 ? `, … ${frames.length - 8} more` : ''}`;

const findLabel = (frames: Frame[], timeline: number, label: string) => {
  for (const [frame, { items }] of frames.entries()) {
    const item = items.find((each) => each.type === 'frameLabel' && each.label.toLowerCase() === label.toLowerCase());

    if (item) {
      return { frame, item };
    }
  }

  const labels = frames.flatMap(({ items }) => items.flatMap((item) => (item.type === 'frameLabel' ? [item.label] : [])));

  return refuse(`Timeline #${timeline} has no frame label "${label}"; its labels: ${labels.join(', ') || 'none'}.`);
};

const planPlacement = (apt: Uint8Array, movie: AptMovie, edit: Extract<AddressedAptEdit, { kind: 'setPlacement' }>, notes: string[]): AptEdit => {
  const frames = readTimeline(apt, movie, edit.timeline);

  checkFrame(frames, edit.timeline, edit.frame);

  const record = frames[edit.frame].items.find((item): item is Extract<FrameItem, { type: 'placeObject' }> => item.type === 'placeObject' && item.depth === edit.depth);

  if (!record) {
    const placed = listPlacedFrames(frames, edit.depth);

    return refuse(
      placed.length
        ? `Frame ${edit.frame} of timeline #${edit.timeline} has no placement record at depth ${edit.depth}; the depth is placed or moved in frames ${formatFrames(placed)}. Address one of those, or use motion to change it over a range of frames.`
        : `Timeline #${edit.timeline} places nothing at depth ${edit.depth}.`,
    );
  }

  const change: PlacementChange = {};

  if (edit.character !== undefined) {
    checkCharacter(movie, edit.character);
    change.character = edit.character;
  }
  if (edit.name !== undefined) {
    if (!isLatin1(edit.name)) {
      refuse('A placement name holds Latin-1 characters only.');
    }
    change.name = edit.name;
  }

  const isPosed = [edit.x, edit.y, edit.scaleX, edit.scaleY, edit.rotation, edit.alpha].some((value) => value !== undefined);

  if (isPosed) {
    const slot = decodeTimeline(apt, frames)[edit.frame].display.get(edit.depth);

    if (!slot) {
      return refuse(`Depth ${edit.depth} shows nothing at frame ${edit.frame} of timeline #${edit.timeline}, so it has no pose to change.`);
    }

    const pose = getPose(slot);
    const posed = withPose(slot, {
      ...pose,
      x: edit.x ?? pose.x,
      y: edit.y ?? pose.y,
      scaleX: edit.scaleX ?? pose.scaleX,
      scaleY: edit.scaleY ?? pose.scaleY,
      rotation: edit.rotation ?? pose.rotation,
      alpha: edit.alpha ?? pose.alpha,
    });

    if ([edit.x, edit.y, edit.scaleX, edit.scaleY, edit.rotation].some((value) => value !== undefined)) {
      change.matrix = posed.matrix;
      change.translate = posed.translate;

      const later = listPlacedFrames(frames.slice(edit.frame + 1), edit.depth, (item) => item.matrix !== undefined || item.character !== undefined).map((at) => at + edit.frame + 1);

      if (later.length) {
        notes.push(`Depth ${edit.depth} of timeline #${edit.timeline} is placed again in frames ${formatFrames(later)}, which keep their own position: the change shows until then. Use motion to change a range of frames.`);
      }
    }
    if (edit.alpha !== undefined) {
      change.colorTransform = posed.colorTransform ?? 0xffffffff;
    }
  }
  if (!Object.keys(change).length) {
    refuse('setPlacement needs at least one of character, x, y, scaleX, scaleY, rotation, alpha or name.');
  }
  return { kind: 'placement', offset: record.offset, change };
};

const planEdit = (apt: Uint8Array, movie: AptMovie, edit: AddressedAptEdit, notes: string[]): AptEdit[] => {
  switch (edit.kind) {
    case 'setText': {
      const character = movie.characters[edit.character];

      if (character?.type !== 'editText') {
        return refuse(`#${edit.character} is ${character ? `a ${character.type}` : 'no character'}, not an edit text; bigfs_describeAsset lists the edit texts.`);
      }
      if (edit.text === undefined && edit.variable === undefined) {
        return refuse('setText needs text, variable or both.');
      }
      if (![edit.text, edit.variable].every((value) => value === undefined || isLatin1(value))) {
        return refuse('Movie text holds Latin-1 characters only; for other text use a $KEY and put the text in the string table.');
      }
      return [
        ...(edit.text === undefined ? [] : [{ kind: 'character' as const, id: edit.character, change: { field: 'text' as const, value: edit.text || undefined } }]),
        ...(edit.variable === undefined ? [] : [{ kind: 'character' as const, id: edit.character, change: { field: 'variable' as const, value: edit.variable || undefined } }]),
      ];
    }
    case 'setPlacement':
      return [planPlacement(apt, movie, edit, notes)];
    case 'placeObject': {
      const frames = readTimeline(apt, movie, edit.timeline);

      checkFrame(frames, edit.timeline, edit.frame);
      checkCharacter(movie, edit.character);
      if (decodeTimeline(apt, frames)[edit.frame].display.has(edit.depth)) {
        return refuse(`Depth ${edit.depth} already shows something at frame ${edit.frame} of timeline #${edit.timeline}: change it with setPlacement, or choose a free depth.`);
      }
      if (edit.name !== undefined && !isLatin1(edit.name)) {
        return refuse('A placement name holds Latin-1 characters only.');
      }
      return [{ kind: 'placeObject', timeline: edit.timeline, frame: edit.frame, depth: edit.depth, character: edit.character, translate: [edit.x ?? 0, edit.y ?? 0], name: edit.name }];
    }
    case 'removeObject': {
      const frames = readTimeline(apt, movie, edit.timeline);

      checkFrame(frames, edit.timeline, edit.frame);
      if (!decodeTimeline(apt, frames)[edit.frame].display.has(edit.depth)) {
        return refuse(`Depth ${edit.depth} shows nothing at frame ${edit.frame} of timeline #${edit.timeline}.`);
      }
      return [{ kind: 'removeObject', timeline: edit.timeline, frame: edit.frame, depth: edit.depth }];
    }
    case 'setButtonRecord': {
      const button = movie.characters[edit.button];

      if (button?.type !== 'button') {
        return refuse(`#${edit.button} is no button.`);
      }

      const record = button.records[edit.record];

      if (!record) {
        return refuse(`Button #${edit.button} has records 0 to ${button.records.length - 1}.`);
      }
      if (edit.character !== undefined) {
        checkCharacter(movie, edit.character);
      }
      if (edit.character === undefined && edit.x === undefined && edit.y === undefined) {
        return refuse('setButtonRecord needs character, x or y.');
      }
      if ((record.flags & 0xf) === 0x8) {
        notes.push(`Record ${edit.record} of button #${edit.button} is its hit area only, which the game never draws.`);
      }
      return [
        {
          kind: 'buttonRecord',
          offset: record.offset,
          character: edit.character,
          translate: edit.x === undefined && edit.y === undefined ? undefined : [edit.x ?? record.translate[0], edit.y ?? record.translate[1]],
        },
      ];
    }
    case 'addFrameLabel': {
      const frames = readTimeline(apt, movie, edit.timeline);

      checkFrame(frames, edit.timeline, edit.frame);
      if (!edit.label || !isLatin1(edit.label)) {
        return refuse('A frame label is a non-empty Latin-1 text.');
      }
      if (frames.some(({ items }) => items.some((item) => item.type === 'frameLabel' && item.label.toLowerCase() === edit.label.toLowerCase()))) {
        return refuse(`Timeline #${edit.timeline} has a label "${edit.label}" already; a goto finds the first one only.`);
      }
      return [{ kind: 'addFrameLabel', timeline: edit.timeline, frame: edit.frame, label: edit.label }];
    }
    case 'renameFrameLabel': {
      const frames = readTimeline(apt, movie, edit.timeline);
      const { item } = findLabel(frames, edit.timeline, edit.label);

      if (!edit.to || !isLatin1(edit.to)) {
        return refuse('A frame label is a non-empty Latin-1 text.');
      }
      notes.push(`Scripts that go to "${edit.label}" by name do not follow the rename; bigfs_describeAsset view=connections lists the gotos.`);
      return [{ kind: 'frameLabel', offset: item.offset, label: edit.to }];
    }
    case 'removeFrameLabel': {
      const frames = readTimeline(apt, movie, edit.timeline);
      const { frame, item } = findLabel(frames, edit.timeline, edit.label);

      return [{ kind: 'removeItem', timeline: edit.timeline, frame, offset: item.offset }];
    }
    case 'motion': {
      readTimeline(apt, movie, edit.timeline);
      try {
        return [{ kind: 'timelineScript', timeline: edit.timeline, operations: parseMotionScript(edit.script) }];
      } catch (error) {
        return refuse(error instanceof MotionScriptError ? `Motion script: ${error.message}` : String(error));
      }
    }
    case 'setConstant':
      return [];
  }
};

export const applyAddressedAptEdit = (image: AptImage, constBytes: Uint8Array, movieOffset: number, edit: AddressedAptEdit): AddressedEditResult => {
  const notes: string[] = [];

  if (edit.kind === 'setConstant') {
    if (typeof edit.value === 'string' && !isLatin1(edit.value)) {
      return refuse('A .const string holds Latin-1 characters only.');
    }
    try {
      const item = parseConst(constBytes).items[edit.index];

      if (item?.kind === 'typed' && typeof edit.value === 'string') {
        return refuse(`Item ${edit.index} is a ${item.value.type} constant, which takes number, not value.`);
      }
      return { constBytes: changeConstItem(constBytes, { index: edit.index, value: edit.value }), notes };
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error));
    }
  }

  const apt = image.bytes;
  const edits = planEdit(apt, parseAptMovie(apt, movieOffset), edit, notes);

  edits.forEach((each) => applyAptEdit(image, movieOffset, each));
  return { constBytes, notes };
};
