import { toChannelImage } from './toChannelImage';
import type { RegionEditor } from './createRegionEditor';
import { getFitScale } from './getFitScale';
import { createActionMenu } from '../shared/createActionMenu';
import { createZoomControl } from '../shared/createZoomControl';
import type { SettingsSection } from '../shared/createPreviewSettings';
import { MAX_ZOOM } from './previewPageSettings';
import type { TextureSettings } from './previewPageSettings';
import type { TextureMessage } from './protocol';
import { l10n } from '../../core/l10n';

const MARGIN = 24;

const byId = <Element extends HTMLElement>(id: string) =>
  document.getElementById(id) as Element;

export const createTexturePage = (
  main: HTMLElement,
  regions: RegionEditor,
  settings: SettingsSection<TextureSettings>,
  events: { onPopOut(): void; onEditImage(): void; onNormalMap(): void; onUpscale(): void },
) => {
  const toolbar = byId('toolbar');
  const status = byId('status');
  const levelSelect = byId<HTMLSelectElement>('level');
  const channelSelect = byId<HTMLSelectElement>('channels');
  const backgroundSelect = byId<HTMLSelectElement>('background');
  const state = {
    zoom: settings.values.zoom,
    levels: [] as TextureMessage['levels'],
    level: 0,
    format: '',
  };
  let canvas: HTMLCanvasElement | undefined;
  let stage: HTMLDivElement | undefined;

  const getVisibleBox = () => {
    const area = main.getBoundingClientRect();
    const box = stage!.getBoundingClientRect();
    const left = Math.max(0, area.left - box.left);
    const top = Math.max(0, area.top - box.top);

    return {
      left,
      top,
      width: Math.min(box.width, area.left + main.clientWidth - box.left) - left,
      height: Math.min(box.height, area.top + main.clientHeight - box.top) - top,
    };
  };

  const fitRegions = () => {
    regions.fit(
      parseFloat(canvas!.style.width),
      parseFloat(canvas!.style.height),
      state.levels[0].width,
      getVisibleBox(),
    );
  };

  const layout = () => {
    const { width, height } = state.levels[state.level];
    const scale =
      state.zoom ||
      getFitScale(
        {
          width: main.clientWidth - MARGIN,
          height: main.clientHeight - MARGIN,
        },
        { width, height },
      );

    canvas!.style.width = `${width * scale}px`;
    canvas!.style.height = `${height * scale}px`;
    canvas!.classList.toggle('pixelated', scale > 1);
    fitRegions();
    zoom.refresh();
    status.textContent =
      `${state.format} · ${width}×${height}` +
      (state.levels.length > 1 ? l10n.t(' · {0} mips', state.levels.length) : '');
  };

  const drawTexture = () => {
    const level = state.levels[state.level];
    const image = toChannelImage(level, channelSelect.value);

    canvas!.width = level.width;
    canvas!.height = level.height;
    canvas!.getContext('2d')!.putImageData(image, 0, 0);
    layout();
  };

  const setZoom = (zoom: number) => {
    state.zoom = zoom;
    settings.set('zoom', zoom);
    layout();
  };

  const getCurrentScale = () => {
    const { width } = state.levels[state.level];

    return parseFloat(canvas!.style.width) / width;
  };

  const zoom = createZoomControl({
    getScale: () => (canvas ? getCurrentScale() : 1),
    setScale(scale, around) {
      const before = getCurrentScale();
      const area = main.getBoundingClientRect();
      const x = around ? around.x - area.left : main.clientWidth / 2;
      const y = around ? around.y - area.top : main.clientHeight / 2;
      const contentX = main.scrollLeft + x;
      const contentY = main.scrollTop + y;

      setZoom(scale);
      main.scrollLeft = (contentX * scale) / before - x;
      main.scrollTop = (contentY * scale) / before - y;
    },
    fit: () => setZoom(0),
    isFitted: () => !state.zoom,
    min: 1 / MAX_ZOOM,
    max: MAX_ZOOM,
  });

  byId('zoom').replaceWith(zoom.element);
  zoom.bindWheel(main);
  byId('edit').replaceWith(
    createActionMenu(l10n.t('Edit'), l10n.t('Edit this texture in another program, build a normal map from it, or upscale it'), () => [
      {
        label: l10n.t('Image…'),
        title: l10n.t('Edit this image in Photoshop, GIMP, Paint.NET, Krita, Affinity Photo or another program; each save there comes back as an unsaved edit here, written with Ctrl+S'),
        onSelect: events.onEditImage,
      },
      {
        label: l10n.t('Normal map…'),
        title: l10n.t('Build a normal map from this texture, or edit it as one, and see it live in the open model previews and map 3D views'),
        onSelect: events.onNormalMap,
      },
      {
        label: l10n.t('Upscale…'),
        title: l10n.t('Upscale this texture to two or four times its size with Lanczos3 or xBRZ, sharpened if you like, compared before and after'),
        onSelect: events.onUpscale,
      },
    ]).element,
  );
  channelSelect.onchange = () => {
    settings.set('channels', channelSelect.value as TextureSettings['channels']);
    drawTexture();
  };
  levelSelect.onchange = () => {
    state.level = Number(levelSelect.value);
    drawTexture();
  };
  backgroundSelect.value = settings.values.background;
  backgroundSelect.onchange = () => {
    settings.set('background', backgroundSelect.value as TextureSettings['background']);
    stage!.className = `stage ${backgroundSelect.value}`;
  };
  byId('popout').onclick = events.onPopOut;
  new ResizeObserver(() => canvas && layout()).observe(main);
  main.addEventListener('scroll', () => canvas && fitRegions());

  return (message: TextureMessage) => {
    document.body.classList.add('texture-page');
    Object.assign(state, {
      levels: message.levels,
      format: message.format,
      level: 0,
    });
    toolbar.hidden = false;
    channelSelect.value = settings.values.channels ?? (message.hasAlpha ? 'rgba' : 'rgb');
    levelSelect.hidden = message.levels.length < 2;
    levelSelect.replaceChildren(
      ...message.levels.map((level, index) => {
        const option = document.createElement('option');

        option.value = String(index);
        option.textContent = l10n.t('Mip {0} ({1}×{2})', index, level.width, level.height);

        return option;
      }),
    );
    stage = document.createElement('div');
    stage.className = `stage ${backgroundSelect.value}`;
    canvas = document.createElement('canvas');
    stage.append(canvas);
    regions.mount(stage);
    main.replaceChildren(stage);
    drawTexture();
  };
};
