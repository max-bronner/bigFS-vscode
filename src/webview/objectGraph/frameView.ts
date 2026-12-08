import type { GraphFrame } from '../../game/objects/objectFrames';
import { FRAME_LABEL_HEIGHT, FRAME_PADDING } from '../../game/objects/objectFrames';
import { formatCount } from '../../core/messages';
import { createButton } from '../shared/createButton';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { paintFamily } from './familyView';
import { getNamespaceFamily } from './namespaceStyle';

const FRAME_NAMESPACES: Record<GraphFrame['kind'], string> = { ability: 'SpecialPower', weaponSet: 'Weapon' };

export const CLOSED_FRAME_WIDTH = 260;

export interface FrameBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameHandlers {
  toggle(frame: GraphFrame): void;
  startDrag(frame: GraphFrame, event: PointerEvent): void;
}

export const getFrameBox = (boxes: readonly FrameBox[], isClosed: boolean): FrameBox => {
  const left = Math.min(...boxes.map((box) => box.x)) - FRAME_PADDING;
  const top = Math.min(...boxes.map((box) => box.y)) - FRAME_PADDING - FRAME_LABEL_HEIGHT;

  if (isClosed) {
    return { x: boxes[0].x - FRAME_PADDING, y: boxes[0].y - FRAME_PADDING - FRAME_LABEL_HEIGHT, width: CLOSED_FRAME_WIDTH, height: FRAME_LABEL_HEIGHT };
  }
  return {
    x: left,
    y: top,
    width: Math.max(...boxes.map((box) => box.x + box.width)) + FRAME_PADDING - left,
    height: Math.max(...boxes.map((box) => box.y + box.height)) + FRAME_PADDING - top,
  };
};

export const createFrameView = (frame: GraphFrame, isClosed: boolean, handlers: FrameHandlers, titles: readonly string[] = []): HTMLElement => {
  const view = element('div', undefined, `frame frame-${frame.kind}${isClosed ? ' closed' : ''}`);
  const bar = element('div', undefined, 'frame-bar');
  const toggle = createButton(isClosed ? '▸' : '▾', isClosed ? l10n.t('Open {0}', frame.label) : l10n.t('Close {0} to one bar', frame.label), () =>
    handlers.toggle(frame),
  );
  const count = formatCount(frame.nodes.length, l10n.t('block'), l10n.t('blocks'));
  const label = element('span', isClosed ? `${frame.label} · ${count}` : frame.label, 'frame-label');

  paintFamily(view, getNamespaceFamily(FRAME_NAMESPACES[frame.kind]));
  toggle.dataset.focus = `frame:${frame.id}`;
  toggle.setAttribute('aria-expanded', String(!isClosed));
  const drag = isClosed && titles.length ? l10n.t('{0}: {1}\nDrag to move them together', count, titles.join(', ')) : l10n.t('Drag to move the whole chain');

  bar.title = frame.detail ? `${frame.detail}\n${drag}` : drag;
  bar.onpointerdown = (event) => {
    if (event.button === 0 && event.target !== toggle) {
      handlers.startDrag(frame, event);
    }
  };
  bar.append(toggle, label);
  view.append(bar);
  return view;
};

export const placeFrameView = (view: HTMLElement, box: FrameBox) => {
  view.style.transform = `translate(${box.x}px, ${box.y}px)`;
  view.style.width = `${box.width}px`;
  view.style.height = `${box.height}px`;
};
