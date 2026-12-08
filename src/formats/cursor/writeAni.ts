import type { AnimatedCursor } from './cursorFrame';
import { writeCur } from './writeCur';
import { l10n } from '../../core/l10n';
import { joinBytes } from '../../core/joinBytes';

const textBytes = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

const chunk = (id: string, body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(8 + body.length + (body.length & 1));

  out.set(textBytes(id));
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);

  return out;
};

const uint32s = (values: number[]): Uint8Array => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);

  values.forEach((value, index) => view.setUint32(index * 4, value, true));

  return out;
};

export const writeAni = ({ frames, steps }: AnimatedCursor): Uint8Array => {
  if (!frames.length || !steps.length) {
    throw new Error(l10n.t('An animation needs at least one frame and one step'));
  }

  const [first] = frames;

  frames.forEach((frame, index) => {
    if (frame.width !== first.width || frame.height !== first.height) {
      throw new Error(
        l10n.t('Frame {0} is {1}x{2}, but frame 1 is {3}x{4}', index + 1, frame.width, frame.height, first.width, first.height),
      );
    }
  });

  steps.forEach((step, index) => {
    if (
      !Number.isInteger(step.frame) ||
      step.frame < 0 ||
      step.frame >= frames.length
    ) {
      throw new Error(l10n.t('Step {0} shows a frame that does not exist', index + 1));
    }

    if (!Number.isInteger(step.jiffies) || step.jiffies < 1) {
      throw new Error(l10n.t('Step {0} needs a duration of at least 1 jiffy', index + 1));
    }
  });

  const header = new Uint8Array(36);
  const view = new DataView(header.buffer);

  view.setUint32(0, 36, true);
  view.setUint32(4, frames.length, true);
  view.setUint32(8, steps.length, true);
  view.setUint32(12, first.width, true);
  view.setUint32(16, first.height, true);
  view.setUint32(28, steps[0].jiffies, true);
  view.setUint32(32, 3, true);

  const icons = frames.map((frame) => chunk('icon', writeCur([frame])));
  const list = chunk(
    'LIST',
    joinBytes([Uint8Array.from(textBytes('fram')), ...icons]),
  );
  const body = joinBytes([
    Uint8Array.from(textBytes('ACON')),
    chunk('anih', header),
    chunk('rate', uint32s(steps.map((step) => step.jiffies))),
    chunk('seq ', uint32s(steps.map((step) => step.frame))),
    list,
  ]);

  return chunk('RIFF', body);
};
