import { l10n } from '../../core/l10n';
import type { RgbaColour } from '../../core/rgbaColour';
import { checkTextureStem, suggestTextureStem } from '../../game/fxTextures/planFxTextureSave';
import { MAX_TEXTURE_SIZE, MIN_TEXTURE_SIZE, renderFxTexture } from '../../game/fxTextures/renderFxTexture';
import type { FxFlipbook } from '../../game/fxTextures/renderFxTexture';
import { createColourPicker } from '../shared/createColourPicker';
import { adoptStyle } from '../shared/adoptStyle';
import { element } from '../shared/element';
import { drawImageUrl } from '../shared/textureThumbnails';
import { isAdditiveSystem } from '../../game/fxTextures/isAdditiveSystem';
import { findDefinition, on, post, state } from './page';
import { particleTextures } from './particleTextures';
import { endTextureOnSystem, showTextureOnSystem } from './preview';
import { SHAPE_PRESETS, createSaveTextureMessage, createTextureDraft, getDraftSettings } from './textureDraft';
import type { ShapeParameter, TextureDraft } from './textureDraft';
import { TEXTURE_TOOLS_STYLE } from './textureToolsStyle';

const PREVIEW_SIZE = 128;
const PRESET_PIXELS = 32;
const PREVIEW_NAME = 'bigfs-texture-creator.tga';
const SIZES = Array.from({ length: Math.log2(MAX_TEXTURE_SIZE / MIN_TEXTURE_SIZE) + 1 }, (_, at) => MIN_TEXTURE_SIZE * 2 ** at);
const INI_EXTENSION = '.tga';
const MAX_SEED = 9999;

let host: HTMLElement | undefined;
let close: (() => void) | undefined;
let openDefinition: string | undefined;

export const mountTextureCreator = (container: HTMLElement): void => {
  adoptStyle(TEXTURE_TOOLS_STYLE);
  host = container;
};

on('effect', () => {
  if (openDefinition !== undefined && !findDefinition(openDefinition)) {
    close?.();
  }
});

const createSliderRow = (label: string, parameter: Omit<ShapeParameter, 'key' | 'getLabel'>, value: number, onInput: (value: number) => void): HTMLElement => {
  const row = element('label', undefined, 'creator-row');
  const slider = element('input');
  const shown = element('span', undefined, 'creator-value');
  const show = () => (shown.textContent = String(Number(Number(slider.value).toFixed(3))));

  slider.type = 'range';
  slider.min = String(parameter.min);
  slider.max = String(parameter.max);
  slider.step = String(parameter.step);
  slider.value = String(value);
  slider.addEventListener('input', () => {
    show();
    onInput(Number(slider.value));
  });
  show();
  row.append(element('span', label, 'creator-label'), slider, shown);
  return row;
};

export const openTextureCreator = (definition: string): void => {
  if (!host) {
    return;
  }
  adoptStyle(TEXTURE_TOOLS_STYLE);
  close?.();

  const container = host;
  const systemName = findDefinition(definition)?.name ?? definition;
  const draft: TextureDraft = createTextureDraft(isAdditiveSystem(findDefinition(definition)));
  const panel = element('div', undefined, 'texture-creator');
  const head = element('div', undefined, 'creator-head');
  const shut = element('button', '×', 'creator-close');
  const canvas = element('canvas', undefined, 'creator-canvas');
  const presets = element('div', undefined, 'creator-presets');
  const parameters = element('div', undefined, 'creator-parameters');
  const look = element('div', undefined, 'creator-look');
  const flipbookPart = element('details', undefined, 'creator-flipbook');
  const stemBox = element('input');
  const problem = element('div', undefined, 'creator-problem');
  const save = element('button', l10n.t('Save'), 'creator-save');
  let isStemTyped = false;
  let isDrawQueued = false;

  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', l10n.t('Create texture'));
  shut.type = save.type = 'button';
  shut.title = l10n.t('Close, keeping the texture the system names');
  head.append(element('span', l10n.t('Create texture'), 'creator-title'), element('span', systemName, 'creator-system'), shut);
  canvas.width = canvas.height = PREVIEW_SIZE;

  const draw = () => {
    isDrawQueued = false;
    if (!panel.isConnected) {
      return;
    }

    const image = renderFxTexture(getDraftSettings(draft, Math.min(draft.size, PREVIEW_SIZE)));
    const context = canvas.getContext('2d');

    canvas.width = image.width;
    canvas.height = image.height;
    context?.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);
    canvas.classList.toggle('on-black', draft.alpha === 'brightness');
    showTextureOnSystem(systemName, PREVIEW_NAME, drawImageUrl(image));
  };
  const redraw = () => {
    if (!isDrawQueued) {
      isDrawQueued = true;
      requestAnimationFrame(draw);
    }
  };

  const checkStem = () => {
    const stem = draft.stem.trim();
    const reason = stem ? checkTextureStem(stem) : l10n.t('Name the texture');

    problem.textContent = reason ?? '';
    problem.hidden = !reason;
    save.disabled = !!reason;
  };
  const suggestStem = () => {
    if (isStemTyped) {
      return;
    }

    const taken = new Set(particleTextures.getListing()?.map((texture) => texture.stem));

    draft.stem = suggestTextureStem({ kind: draft.kind }, (stem) => taken.has(stem));
    stemBox.value = draft.stem;
    checkStem();
  };

  const showParameters = () => {
    const preset = SHAPE_PRESETS.find((each) => each.kind === draft.kind)!;
    const shape = draft.shapes[draft.kind] as unknown as Record<string, number>;
    const rows = preset.parameters.map((parameter) =>
      createSliderRow(parameter.getLabel(), parameter, shape[parameter.key], (value) => {
        shape[parameter.key] = value;
        redraw();
      }),
    );

    if (preset.hasSeed) {
      const row = element('label', undefined, 'creator-row');
      const seed = element('input');
      const roll = element('button', '⟳');

      seed.type = 'number';
      seed.min = '0';
      seed.max = String(MAX_SEED);
      seed.value = String(shape.seed);
      seed.addEventListener('input', () => {
        shape.seed = Math.round(Number(seed.value) || 0);
        redraw();
      });
      roll.type = 'button';
      roll.title = l10n.t('Another seed');
      roll.addEventListener('click', () => {
        shape.seed = Math.floor(Math.random() * MAX_SEED);
        seed.value = String(shape.seed);
        redraw();
      });
      row.append(element('span', l10n.t('Seed'), 'creator-label'), seed, roll);
      rows.push(row);
    }
    parameters.replaceChildren(...rows);
    presets.querySelectorAll<HTMLElement>('button').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.kind === draft.kind)));
  };

  presets.setAttribute('role', 'group');
  presets.setAttribute('aria-label', l10n.t('Shape'));
  presets.append(
    ...SHAPE_PRESETS.map((preset) => {
      const button = element('button', undefined, 'creator-preset');
      const thumbnail = element('img');
      const source = drawImageUrl(renderFxTexture({ size: PRESET_PIXELS, shape: preset.shape, alpha: 'brightness' }));

      button.type = 'button';
      button.dataset.kind = preset.kind;
      button.title = preset.getLabel();
      button.setAttribute('aria-label', preset.getLabel());
      thumbnail.alt = '';
      thumbnail.width = thumbnail.height = PRESET_PIXELS;
      if (source) {
        thumbnail.src = source;
      }
      button.append(thumbnail);
      button.addEventListener('click', () => {
        draft.kind = preset.kind;
        showParameters();
        suggestStem();
        redraw();
      });
      return button;
    }),
  );

  const size = element('select');

  size.setAttribute('aria-label', l10n.t('Size'));
  size.title = l10n.t('Pixels across the texture');
  size.append(...SIZES.map((each) => new Option(`${each}²`, String(each), false, each === draft.size)));
  size.addEventListener('change', () => {
    draft.size = Number(size.value);
    redraw();
  });

  const takeColour = (picked: RgbaColour) => {
    draft.colour = [Math.round(picked.red * 255), Math.round(picked.green * 255), Math.round(picked.blue * 255)];
    redraw();
  };
  const colour = createColourPicker({
    value: { red: draft.colour[0] / 255, green: draft.colour[1] / 255, blue: draft.colour[2] / 255, alpha: 1 },
    label: l10n.t('Colour'),
    onInput: takeColour,
    onChange: takeColour,
  });
  const greyLabel = element('label', undefined, 'creator-check');
  const grey = element('input');

  grey.type = 'checkbox';
  grey.addEventListener('change', () => {
    draft.isGreyscale = grey.checked;
    colour.element.disabled = grey.checked;
    redraw();
  });
  greyLabel.title = l10n.t('White, for the system\'s colour keys to tint');
  greyLabel.append(grey, l10n.t('Greyscale'));

  const alpha = element('select');

  alpha.setAttribute('aria-label', l10n.t('Alpha'));
  alpha.append(
    new Option(l10n.t('Colour on black'), 'brightness', false, draft.alpha === 'brightness'),
    new Option(l10n.t('Shape in alpha'), 'separate', false, draft.alpha === 'separate'),
  );
  alpha.title = l10n.t('Colour on black for an additive system, saved as DXT1; the shape in alpha for an alpha-blended one, saved as DXT5');
  alpha.addEventListener('change', () => {
    draft.alpha = alpha.value === 'separate' ? 'separate' : 'brightness';
    redraw();
  });
  look.append(size, colour.element, greyLabel, alpha);

  const flipbookSummary = element('summary');
  const flipbookOn = element('input');
  const perRow = element('select');
  const frames = element('input');
  const flipbook = draft.flipbook as unknown as Record<keyof FxFlipbook, number>;
  const frameRow = element('label', undefined, 'creator-row');

  flipbookOn.type = 'checkbox';
  flipbookOn.setAttribute('aria-label', l10n.t('Flipbook'));
  flipbookOn.addEventListener('click', (event) => event.stopPropagation());
  flipbookOn.addEventListener('change', () => {
    draft.hasFlipbook = flipbookOn.checked;
    flipbookPart.open ||= flipbookOn.checked;
    redraw();
  });
  flipbookSummary.append(flipbookOn, l10n.t('Flipbook for GpuDraw'));
  perRow.setAttribute('aria-label', l10n.t('Frames per row'));
  perRow.append(...[1, 2, 4, 8].map((each) => new Option(l10n.t('{0} per row', each), String(each), false, each === draft.flipbook.framesPerRow)));
  perRow.addEventListener('change', () => {
    flipbook.framesPerRow = Number(perRow.value);
    redraw();
  });
  frames.type = 'number';
  frames.min = '1';
  frames.max = '64';
  frames.value = String(draft.flipbook.frames);
  frames.addEventListener('input', () => {
    flipbook.frames = Math.max(1, Math.round(Number(frames.value) || 1));
    redraw();
  });
  frameRow.append(element('span', l10n.t('Frames'), 'creator-label'), frames, perRow);
  flipbookPart.append(
    flipbookSummary,
    frameRow,
    ...(
      [
        ['scaleFrom', l10n.t('Scale from')],
        ['scaleTo', l10n.t('Scale to')],
        ['fadeFrom', l10n.t('Fade from')],
        ['fadeTo', l10n.t('Fade to')],
      ] as const
    ).map(([key, label]) =>
      createSliderRow(label, { min: key.startsWith('scale') ? 0.05 : 0, max: 1, step: 0.01 }, flipbook[key], (value) => {
        flipbook[key] = value;
        redraw();
      }),
    ),
  );

  const nameRow = element('label', undefined, 'creator-row creator-name');

  stemBox.type = 'text';
  stemBox.spellcheck = false;
  stemBox.title = l10n.t('Saved as art/compiledtextures/<first two letters>/<name>.dds; ParticleName writes <name>.tga');
  stemBox.addEventListener('input', () => {
    isStemTyped = true;
    draft.stem = stemBox.value;
    checkStem();
  });
  nameRow.append(element('span', l10n.t('Name'), 'creator-label'), stemBox, element('span', INI_EXTENSION, 'creator-value'));
  save.title = l10n.t('Save the texture into the mod and set it as this system\'s ParticleName');
  save.addEventListener('click', () => {
    checkStem();
    if (save.disabled) {
      return;
    }
    save.disabled = true;
    save.textContent = l10n.t('Saving…');
    post(createSaveTextureMessage(draft, state.revision, definition));
  });

  const foot = element('div', undefined, 'creator-foot');

  foot.append(problem, save);
  panel.append(head, canvas, presets, parameters, look, flipbookPart, nameRow, foot);

  const stopListening = particleTextures.onChange((change) => {
    if (change.kind === 'listing') {
      suggestStem();
    } else if (change.kind === 'reset' || (change.kind === 'saved' && change.name.toLowerCase() === `${draft.stem.trim().toLowerCase()}${INI_EXTENSION}`)) {
      close?.();
    } else if (change.kind === 'saveFailed') {
      save.textContent = l10n.t('Save');
      checkStem();
    }
  });

  openDefinition = definition;
  close = () => {
    close = undefined;
    openDefinition = undefined;
    stopListening();
    endTextureOnSystem();
    panel.remove();
  };
  shut.addEventListener('click', () => close?.());
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close?.();
    }
  });

  container.append(panel);
  showParameters();
  suggestStem();
  draw();
  presets.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
};
