import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import type { SettingsSection } from '../shared/createPreviewSettings';
import { createCompareLink } from './createCompareLink';
import type { CompareLink } from './createCompareLink';
import { MAX_ZOOM } from './previewPageSettings';
import type { TextureSettings } from './previewPageSettings';
import type { ComparedSide, TextureMessage } from './protocol';

const MARGIN = 24;

export interface TextureViewState {
  shownWidth: number;
  channels: 'rgba' | 'rgb' | 'alpha';
  background: TextureSettings['background'];
  level: number;
  scroll: [number, number];
}

export interface TextureCompare {
  link: CompareLink<TextureViewState>;
  show(side: ComparedSide, message: TextureMessage): void;
}

const createSelect = (title: string, options: [string, string][]) => {
  const select = element('select');

  select.title = title;
  select.append(...options.map(([value, label]) => new Option(label, value)));
  return select;
};

const getScrollFraction = (area: HTMLElement): [number, number] => [
  area.scrollLeft / Math.max(1, area.scrollWidth - area.clientWidth),
  area.scrollTop / Math.max(1, area.scrollHeight - area.clientHeight),
];

export const createTextureCompare = (
  roots: Readonly<Record<ComparedSide, HTMLElement>>,
  settings: SettingsSection<TextureSettings>,
  onLockChange: (isLocked: boolean) => void,
): TextureCompare => {
  const createSide = (name: ComparedSide) => {
    const root = roots[name];
    const tools = element('div', undefined, 'compare-tools');
    const fit = element('button', l10n.t('Fit'));
    const actual = element('button', '1:1');
    const zoomOut = element('button', '−');
    const zoomIn = element('button', '+');
    const channels = createSelect(l10n.t('Channels'), [['rgba', 'RGBA'], ['rgb', 'RGB'], ['alpha', l10n.t('Alpha')]]);
    const background = createSelect(l10n.t('Background'), [
      ['checker', l10n.t('Checker')],
      ['black', l10n.t('Black')],
      ['white', l10n.t('White')],
    ]);
    const levelSelect = createSelect(l10n.t('Mip level'), []);
    const status = element('span', undefined, 'compare-status');
    const area = element('div', undefined, 'compare-area');
    const stage = element('div', undefined, 'stage');
    const canvas = element('canvas');
    let message: TextureMessage | undefined;
    let zoom = settings.values.zoom;
    let settingScroll: [number, number] | undefined;

    fit.title = l10n.t('Fit to window');
    actual.title = l10n.t('Actual size');
    zoomOut.title = l10n.t('Zoom out');
    zoomIn.title = l10n.t('Zoom in');
    background.value = settings.values.background;
    stage.append(canvas);
    area.append(stage);
    tools.append(fit, actual, zoomOut, zoomIn, channels, background, levelSelect, status);
    root.replaceChildren(tools, area);

    const getLevel = () => message?.levels[Number(levelSelect.value)] ?? message?.levels[0];

    const layout = () => {
      const level = getLevel();

      if (!level) {
        return;
      }

      const scale =
        zoom ||
        Math.max(
          1 / MAX_ZOOM,
          Math.min((area.clientWidth - MARGIN) / level.width, (area.clientHeight - MARGIN) / level.height),
        );

      canvas.style.width = `${level.width * scale}px`;
      canvas.style.height = `${level.height * scale}px`;
      canvas.classList.toggle('pixelated', scale > 1);
      fit.setAttribute('aria-pressed', String(!zoom));
      actual.setAttribute('aria-pressed', String(zoom === 1));
      status.textContent =
        `${message!.format} · ${message!.levels[0].width}×${message!.levels[0].height}` +
        (message!.levels.length > 1 ? l10n.t(' · {0} mips', message!.levels.length) : '') +
        ` · ${Math.round(scale * 100)}%`;
    };

    const draw = () => {
      const level = getLevel();

      if (!level) {
        return;
      }

      const { width, height, pixels } = level;
      const image = new ImageData(width, height);
      const mode = channels.value;

      for (let at = 0; at < pixels.length; at += 4) {
        if (mode === 'alpha') {
          image.data.fill(pixels[at + 3], at, at + 3);
          image.data[at + 3] = 255;
        } else {
          image.data[at] = pixels[at];
          image.data[at + 1] = pixels[at + 1];
          image.data[at + 2] = pixels[at + 2];
          image.data[at + 3] = mode === 'rgb' ? 255 : pixels[at + 3];
        }
      }
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d')?.putImageData(image, 0, 0);
      layout();
    };

    const setScroll = ([across, down]: [number, number]) => {
      const left = Math.round(across * Math.max(0, area.scrollWidth - area.clientWidth));
      const top = Math.round(down * Math.max(0, area.scrollHeight - area.clientHeight));

      if (Math.abs(area.scrollLeft - left) > 1 || Math.abs(area.scrollTop - top) > 1) {
        settingScroll = [left, top];
        area.scrollLeft = left;
        area.scrollTop = top;
      }
    };

    const getState = (): TextureViewState => ({
      shownWidth: zoom * (getLevel()?.width ?? 0),
      channels: channels.value as TextureViewState['channels'],
      background: background.value as TextureViewState['background'],
      level: Number(levelSelect.value) || 0,
      scroll: getScrollFraction(area),
    });

    const setState = (state: Partial<TextureViewState>) => {
      if (state.channels !== undefined && state.channels !== channels.value) {
        channels.value = state.channels;
        draw();
      }
      if (state.background !== undefined) {
        background.value = state.background;
        stage.className = `stage ${state.background}`;
      }
      if (state.level !== undefined && message) {
        const level = String(Math.min(state.level, message.levels.length - 1));

        if (level !== levelSelect.value) {
          levelSelect.value = level;
          draw();
        }
      }
      const width = getLevel()?.width;

      if (state.shownWidth !== undefined && width) {
        zoom = state.shownWidth && Math.max(1 / MAX_ZOOM, Math.min(MAX_ZOOM, state.shownWidth / width));
        layout();
      }
      if (state.scroll) {
        setScroll(state.scroll);
      }
    };

    const byHand = (parts: (keyof TextureViewState)[], run: () => void) => () => {
      run();
      link.follow(name, parts);
    };

    const setZoom = (next: number) => {
      zoom = next;
      settings.set('zoom', next);
      layout();
    };
    const getScale = () => parseFloat(canvas.style.width) / (getLevel()?.width ?? 1);

    fit.onclick = byHand(['shownWidth', 'scroll'], () => setZoom(0));
    actual.onclick = byHand(['shownWidth', 'scroll'], () => setZoom(1));
    zoomIn.onclick = byHand(['shownWidth', 'scroll'], () => setZoom(Math.min(MAX_ZOOM, getScale() * 2)));
    zoomOut.onclick = byHand(['shownWidth', 'scroll'], () => setZoom(Math.max(1 / MAX_ZOOM, getScale() / 2)));
    channels.onchange = byHand(['channels'], () => {
      settings.set('channels', channels.value as TextureViewState['channels']);
      draw();
    });
    background.onchange = byHand(['background'], () => {
      settings.set('background', background.value as TextureViewState['background']);
      stage.className = `stage ${background.value}`;
    });
    levelSelect.onchange = byHand(['level'], draw);
    area.addEventListener('scroll', () => {
      if (
        settingScroll &&
        Math.abs(area.scrollLeft - settingScroll[0]) <= 1 &&
        Math.abs(area.scrollTop - settingScroll[1]) <= 1
      ) {
        settingScroll = undefined;
        return;
      }
      settingScroll = undefined;
      link.follow(name, ['scroll']);
    });

    let dragging: { x: number; y: number } | undefined;

    area.addEventListener('pointerdown', (event) => {
      if (event.button === 0) {
        area.setPointerCapture(event.pointerId);
        dragging = { x: event.clientX, y: event.clientY };
      }
    });
    area.addEventListener('pointermove', (event) => {
      if (dragging) {
        area.scrollLeft -= event.clientX - dragging.x;
        area.scrollTop -= event.clientY - dragging.y;
        dragging = { x: event.clientX, y: event.clientY };
      }
    });
    area.addEventListener('pointerup', () => (dragging = undefined));
    new ResizeObserver(() => layout()).observe(area);

    return {
      getState,
      setState,
      show: (next: TextureMessage) => {
        message = next;
        channels.value = settings.values.channels ?? (next.hasAlpha ? 'rgba' : 'rgb');
        stage.className = `stage ${background.value}`;
        levelSelect.hidden = next.levels.length < 2;
        levelSelect.replaceChildren(
          ...next.levels.map(
            (level, index) => new Option(l10n.t('Mip {0} ({1}×{2})', index, level.width, level.height), String(index)),
          ),
        );
        draw();
      },
      hasTexture: () => !!message,
    };
  };

  const sides = { original: createSide('original'), changed: createSide('changed') };
  const link = createCompareLink<TextureViewState>(sides, onLockChange);

  return {
    link,
    show: (name, message) => {
      sides[name].show(message);
      if (sides.original.hasTexture() && sides.changed.hasTexture()) {
        link.align();
      }
    },
  };
};
