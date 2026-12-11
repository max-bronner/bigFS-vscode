import type { RgbaImage } from '../../formats/texture/textureTools';

export interface EditHistory {
  readonly current: RgbaImage;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isDirty: boolean;
  push(image: RgbaImage): void;
  undo(): void;
  redo(): void;
  markSaved(): void;
}

const MAX_KEPT_BYTES = 256 * 1024 * 1024;

export const createEditHistory = (opened: RgbaImage, maxBytes = MAX_KEPT_BYTES): EditHistory => {
  const steps = [opened];
  let at = 0;
  let saved = 0;

  const forgetOldest = () => {
    let bytes = steps.reduce((sum, step) => sum + step.pixels.length, 0);

    while (steps.length > 1 && bytes > maxBytes) {
      bytes -= steps[0].pixels.length;
      steps.shift();
      at--;
      saved--;
    }
  };

  return {
    get current() {
      return steps[at];
    },
    get canUndo() {
      return at > 0;
    },
    get canRedo() {
      return at < steps.length - 1;
    },
    get isDirty() {
      return at !== saved;
    },
    push(image) {
      steps.splice(at + 1);
      if (saved > at) {
        saved = -1;
      }
      steps.push(image);
      at++;
      forgetOldest();
    },
    undo() {
      at = Math.max(0, at - 1);
    },
    redo() {
      at = Math.min(steps.length - 1, at + 1);
    },
    markSaved() {
      saved = at;
    },
  };
};
