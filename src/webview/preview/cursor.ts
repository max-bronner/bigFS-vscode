import {
  JIFFIES_PER_SECOND,
  jiffiesToMilliseconds,
} from '../../formats/cursor/jiffies';
import type { CursorFrame } from '../../formats/cursor/cursorFrame';
import { drawCursorFrame, pickCursorScale } from '../shared/drawCursorFrame';
import { element } from '../shared/element';
import type { CursorMessage } from './protocol';
import { l10n } from '../../core/l10n';

export type SaveFrame = (index: number) => void;

const createSaveButton = (title: string, save: () => void) => {
  const button = element('button', l10n.t('Save as PNG'));

  button.title = title;
  button.onclick = save;
  return button;
};

const describeFrame = ({ width, height, hotspotX, hotspotY }: CursorFrame) =>
  l10n.t('{0} × {1} · hotspot {2}, {3}', width, height, hotspotX, hotspotY);

const createFrameCard = (frame: CursorFrame, caption: string, saveButton: HTMLButtonElement) => {
  const card = element('figure');
  const stage = element('div', undefined, 'stage checker');
  const canvas = element('canvas', undefined, 'pixelated');

  card.style.margin = '0';
  drawCursorFrame(canvas, frame, pickCursorScale(frame));
  stage.append(canvas);
  saveButton.style.marginTop = '4px';
  card.append(stage, element('figcaption', caption), saveButton);

  return card;
};

const createPlayer = (
  frames: CursorFrame[],
  steps: NonNullable<CursorMessage['steps']>,
  saveFrame: SaveFrame,
) => {
  const canvas = element('canvas', undefined, 'pixelated');
  const stage = element('div', undefined, 'stage checker');
  const bar = element('div', undefined, 'controls');
  const play = element('button');
  const slider = element('input');
  const label = element('span', undefined, 'status');
  const scale = pickCursorScale(frames[0], 192);
  let step = 0;
  let timer: number | undefined;

  slider.type = 'range';
  slider.min = '0';
  slider.max = String(steps.length - 1);
  stage.append(canvas);
  bar.append(
    play,
    slider,
    label,
    createSaveButton(l10n.t('Save the frame shown as PNG'), () => saveFrame(steps[step].frame)),
  );

  const show = (index: number) => {
    step = index;

    const { frame, jiffies } = steps[step];

    drawCursorFrame(canvas, frames[frame], scale);
    slider.value = String(step);
    label.textContent = l10n.t('step {0} / {1} · frame {2} · {3} ms', step + 1, steps.length, frame + 1, jiffiesToMilliseconds(jiffies));
  };
  const stop = () => {
    window.clearTimeout(timer);
    timer = undefined;
    play.textContent = l10n.t('Play');
  };
  const schedule = () => {
    timer = window.setTimeout(
      () => {
        show((step + 1) % steps.length);
        schedule();
      },
      Math.max(1, jiffiesToMilliseconds(steps[step].jiffies)),
    );
  };
  const start = () => {
    play.textContent = l10n.t('Pause');
    schedule();
  };

  play.onclick = () => (timer === undefined ? start() : stop());
  slider.oninput = () => {
    stop();
    show(Number(slider.value));
  };
  show(0);
  start();

  return [bar, stage];
};

export const showCursor = (
  main: HTMLElement,
  { frames, steps }: CursorMessage,
  saveFrame: SaveFrame,
) => {
  const list = element('div');
  const loopJiffies = steps?.reduce((sum, step) => sum + step.jiffies, 0) ?? 0;
  const facts = element(
    'p',
    steps
      ? l10n.t('{0} frames · {1} steps · {2} s a loop · {3} × {4}', frames.length, steps.length, (loopJiffies / JIFFIES_PER_SECOND).toFixed(2), frames[0].width, frames[0].height)
      : frames.length > 1
        ? l10n.t('{0} images', frames.length)
        : '',
  );

  list.style.cssText =
    'display: flex; flex-wrap: wrap; gap: 16px; margin-top: 12px';
  list.append(
    ...frames.map((frame, index) =>
      createFrameCard(
        frame,
        steps
          ? l10n.t('frame {0} · hotspot {1}, {2}', index + 1, frame.hotspotX, frame.hotspotY)
          : describeFrame(frame),
        createSaveButton(
          frames.length > 1 ? l10n.t('Save frame {0} as PNG', index + 1) : l10n.t('Save this image as PNG'),
          () => saveFrame(index),
        ),
      ),
    ),
  );
  main.replaceChildren(
    ...(steps ? createPlayer(frames, steps, saveFrame) : []),
    facts,
    list,
  );
};
