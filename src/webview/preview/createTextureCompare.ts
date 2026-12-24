import { toChannelImage } from './toChannelImage';
import { l10n } from '../../core/l10n';
import { createZoomControl } from '../shared/createZoomControl';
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

    background.value = settings.values.background;
    stage.append(canvas);
    area.append(stage);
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
      zoomControl.refresh();
      status.textContent =
        `${message!.format} · ${message!.levels[0].width}×${message!.levels[0].height}` +
        (message!.levels.length > 1 ? l10n.t(' · {0} mips', message!.levels.length) : '');
    };

    const draw = () => {
      const level = getLevel();

      if (!level) {
        return;
      }

      const image = toChannelImage(level, channels.value);
      canvas.width = level.width;
      canvas.height = level.height;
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
    const byHandWith =
      <A extends unknown[]>(parts: (keyof TextureViewState)[], run: (...args: A) => void) =>
      (...args: A) => {
        run(...args);
        link.follow(name, parts);
      };

    const setZoom = (next: number) => {
      zoom = next;
      settings.set('zoom', next);
      layout();
    };
    const getScale = () => parseFloat(canvas.style.width) / (getLevel()?.width ?? 1);

    const zoomControl = createZoomControl(
      {
        getScale: () => (getLevel() ? getScale() : 1),
        setScale: byHandWith(['shownWidth', 'scroll'], (scale: number, around?: { x: number; y: number }) => {
          const before = getScale();
          const box = area.getBoundingClientRect();
          const x = around ? around.x - box.left : area.clientWidth / 2;
          const y = around ? around.y - box.top : area.clientHeight / 2;
          const contentX = area.scrollLeft + x;
          const contentY = area.scrollTop + y;

          setZoom(scale);
          area.scrollLeft = (contentX * scale) / before - x;
          area.scrollTop = (contentY * scale) / before - y;
        }),
        fit: byHand(['shownWidth', 'scroll'], () => setZoom(0)),
        isFitted: () => !zoom,
        min: 1 / MAX_ZOOM,
        max: MAX_ZOOM,
      },
      { hasKeys: name === 'original' },
    );

    zoomControl.bindWheel(area);
    tools.append(zoomControl.element, channels, background, levelSelect, status);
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
  const showFollowing = (isLocked: boolean) => roots.changed.querySelector('.compare-tools')?.classList.toggle('is-following', isLocked);
  const link = createCompareLink<TextureViewState>(sides, (isLocked) => {
    showFollowing(isLocked);
    onLockChange(isLocked);
  });

  showFollowing(link.isLocked());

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
