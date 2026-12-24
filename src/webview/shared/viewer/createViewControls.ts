import { DEFAULT_HOUSE_COLOUR } from '../../../formats/w3d/w3dHouseColour';
import type { PlayerColour } from '../../../formats/w3d/w3dHouseColour';
import type { Rgb } from '../../../formats/w3d/w3dMaterialChunks';
import { element } from '../element';
import { createColourPicker } from '../createColourPicker';
import { formatHexColour } from '../../../core/rgbaColour';
import type { RgbaColour } from '../../../core/rgbaColour';
import type { SettingsSection } from '../createPreviewSettings';
import type { ViewerModel } from './describeModel';
import { SKIES } from './viewerSettings';
import type { ViewerSettings } from './viewerSettings';
import { l10n } from '../../../core/l10n';

const CUSTOM_SKY = 'custom';
const NO_HOUSE_COLOUR = 'none';
const CUSTOM_HOUSE_COLOUR = 'custom';

export interface ViewChoices {
  showBones: boolean;
  showBoneNames: boolean;
  showMeshes: boolean;
  showTextures: boolean;
  houseColour: Rgb | null;
  showBoxes: boolean;
  showGrid: boolean;
  lod: number | undefined;
  sky: string;
}

export interface ViewControlsState extends ViewChoices {
  houseChoice: string;
}

export interface ViewControls {
  basicControls: HTMLElement[];
  settingsControls: HTMLElement[];
  choices: ViewChoices;
  setModel(model: ViewerModel | undefined, showsBareSkeleton?: boolean): void;
  toggleBones(): void;
  getState(): ViewControlsState;
  setState(state: ViewControlsState): void;
}

const pressedButton = (text: string, title: string, pressed: boolean) => {
  const button = element('button', text);

  button.title = title;
  button.setAttribute('aria-pressed', String(pressed));
  return button;
};

const toHex = ([red, green, blue]: Rgb) => formatHexColour({ red, green, blue, alpha: 1 }, false).toLowerCase();

const fromHex = (hex: string): Rgb =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb;

const toRgba = ([red, green, blue]: Rgb): RgbaColour => ({ red, green, blue, alpha: 1 });

const toRgb = ({ red, green, blue }: RgbaColour): Rgb => [red, green, blue];

const hasHouseColour = (model: ViewerModel | undefined) =>
  !!model?.meshes.some((mesh) => mesh.draws?.some((draw) => draw.houseMask !== undefined));

const describeLevel = (
  { meshes, maxScreenSize }: { meshes: unknown[]; maxScreenSize?: number },
  at: number,
) =>
  l10n.t('LOD {0}: {1} meshes, {2}', at, meshes.length, maxScreenSize === undefined ? 'finest' : l10n.t('max screen size {0}', maxScreenSize));

export const isShowingBones = (
  picked: boolean | undefined,
  model: ViewerModel | undefined,
  showsBareSkeleton: boolean,
): boolean => picked ?? (showsBareSkeleton && !!model?.skeleton && !model.meshes.length);

export const getKeptLevel = (levelCount: number, picked: number | undefined): number | undefined =>
  levelCount > 1 && picked !== undefined && picked < levelCount ? picked : undefined;

export const createViewControls = (
  onChange: (status: string) => void,
  settings: SettingsSection<ViewerSettings>,
  onInput: () => void = () => undefined,
): ViewControls => {
  const kept = settings.values;
  const choices: ViewChoices = {
    showBones: false,
    showBoneNames: kept.boneNames,
    showMeshes: kept.meshes,
    showTextures: kept.textures,
    houseColour: DEFAULT_HOUSE_COLOUR,
    showBoxes: kept.boxes,
    showGrid: kept.grid,
    lod: undefined,
    sky: kept.sky.toLowerCase(),
  };
  const bones = pressedButton(
    l10n.t('Bones'),
    l10n.t('Bones (B): show the skeleton, attachment points in blue; hover a joint for its name'),
    false,
  );
  const names = pressedButton(
    l10n.t('Bone names'),
    l10n.t('Name every bone beside its joint, not only the one under the pointer'),
    choices.showBoneNames,
  );
  const model = pressedButton(l10n.t('Model'), l10n.t('Draw the meshes'), choices.showMeshes);
  const textures = pressedButton(
    l10n.t('Textures'),
    l10n.t('Draw the textures; off, every part is one plain colour'),
    choices.showTextures,
  );
  const house = element('select');
  const customHouse = createColourPicker({
    value: toRgba(DEFAULT_HOUSE_COLOUR),
    label: l10n.t('House colour'),
    onInput: (colour) => {
      setHouseColour(toRgb(colour), toHex(toRgb(colour)));
      onInput();
    },
    onChange: (colour) => settings.set('customHouse', toHex(toRgb(colour))),
  });
  const boxes = pressedButton(l10n.t('Boxes'), l10n.t('Draw the collision boxes as wireframes'), choices.showBoxes);
  const grid = pressedButton(l10n.t('Grid'), l10n.t('Draw the ground grid'), choices.showGrid);
  const levels = element('select');
  const sky = element('select');
  const customSky = createColourPicker({
    value: toRgba(fromHex(choices.sky)),
    label: l10n.t('Background colour'),
    onInput: (colour) => {
      setSky(toHex(toRgb(colour)));
      onInput();
    },
    onChange: () => settings.set('sky', choices.sky),
  });
  let boxCount = 0;
  let pickedBones = kept.bones ?? undefined;
  let pickedLevel = kept.lod ?? undefined;

  levels.title = l10n.t('HLOD level of detail');
  sky.title = l10n.t('Background colour of the view');
  sky.append(
    ...SKIES.map(([label, value]) => new Option(l10n.t('Background: {0}', label), value)),
    new Option(l10n.t('Background: custom…'), CUSTOM_SKY),
  );
  customSky.element.hidden = true;
  house.title = l10n.t('House colour: the player colour house-coloured parts take');
  customHouse.element.hidden = true;
  house.hidden = true;

  const toggle = (
    button: HTMLButtonElement,
    key:
      | 'showBones'
      | 'showBoneNames'
      | 'showMeshes'
      | 'showTextures'
      | 'showBoxes'
      | 'showGrid',
    describe: (on: boolean) => string,
    keptAs?: 'boneNames' | 'meshes' | 'textures' | 'boxes' | 'grid',
  ) => {
    const flip = () => {
      choices[key] = !choices[key];
      button.setAttribute('aria-pressed', String(choices[key]));
      if (keptAs) {
        settings.set(keptAs, choices[key]);
      }
      onChange(describe(choices[key]));
    };

    button.onclick = () => {
      flip();
      onInput();
    };
    return flip;
  };
  const toggleBones = toggle(
    bones,
    'showBones',
    (on) => l10n.t('bones {0}', on ? 'shown' : 'hidden'),
  );

  const pickBones = () => {
    toggleBones();
    pickedBones = choices.showBones;
    settings.set('bones', pickedBones);
  };

  bones.onclick = () => {
    pickBones();
    onInput();
  };

  const toggleNames = toggle(
    names,
    'showBoneNames',
    (on) => l10n.t('bone names {0}', on ? 'shown' : l10n.t('on hover')),
    'boneNames',
  );

  names.onclick = () => {
    toggleNames();
    if (choices.showBoneNames && !choices.showBones) {
      pickBones();
    }
    onInput();
  };
  toggle(model, 'showMeshes', (on) => l10n.t('model {0}', on ? 'shown' : 'hidden'), 'meshes');
  toggle(textures, 'showTextures', (on) => l10n.t('textures {0}', on ? 'shown' : 'off'), 'textures');

  let playerColours: PlayerColour[] = [];
  const setHouseColour = (colour: Rgb | null, label: string) => {
    choices.houseColour = colour;
    onChange(l10n.t('house colour {0}', label));
  };

  const setPlayerColours = (next: PlayerColour[]) => {
    const picked = kept.house;

    playerColours = next.length ? next : [{ name: l10n.t('Blue'), colour: DEFAULT_HOUSE_COLOUR }];
    house.replaceChildren(
      new Option(l10n.t('No house colour'), NO_HOUSE_COLOUR),
      ...playerColours.map(({ name }, at) => new Option(l10n.t('House: {0}', name), String(at))),
      new Option(l10n.t('House: custom…'), CUSTOM_HOUSE_COLOUR),
    );
    house.value = [...house.options].some((option) => option.value === picked) ? picked : '0';
    if (house.value === NO_HOUSE_COLOUR) {
      choices.houseColour = null;
    } else if (house.value === CUSTOM_HOUSE_COLOUR) {
      customHouse.value = toRgba(kept.customHouse ? fromHex(kept.customHouse) : DEFAULT_HOUSE_COLOUR);
      choices.houseColour = toRgb(customHouse.value);
    } else {
      choices.houseColour = playerColours[Number(house.value)].colour;
    }
  };

  house.onchange = () => {
    const isCustom = house.value === CUSTOM_HOUSE_COLOUR;

    customHouse.element.hidden = !isCustom;
    settings.set('house', house.value);
    if (house.value === NO_HOUSE_COLOUR) {
      setHouseColour(null, 'off');
    } else if (isCustom) {
      customHouse.value = toRgba(choices.houseColour ?? DEFAULT_HOUSE_COLOUR);
      customHouse.open();
    } else {
      const { name, colour } = playerColours[Number(house.value)];

      setHouseColour(colour, name);
    }
    onInput();
  };
  setPlayerColours([]);
  toggle(boxes, 'showBoxes', (on) => l10n.t('boxes {0} ({1})', on ? 'shown' : 'hidden', boxCount), 'boxes');
  toggle(grid, 'showGrid', (on) => l10n.t('grid {0}', on ? 'shown' : 'hidden'), 'grid');
  levels.onchange = () => {
    choices.lod = Number(levels.value);
    pickedLevel = choices.lod;
    settings.set('lod', pickedLevel);
    onChange(`LOD ${choices.lod}`);
    onInput();
  };
  const setSky = (colour: string) => {
    choices.sky = colour;
    onChange('');
  };

  sky.onchange = () => {
    const isCustom = sky.value === CUSTOM_SKY;

    customSky.element.hidden = !isCustom;
    if (!isCustom) {
      setSky(sky.value);
      settings.set('sky', sky.value);
      onInput();
      return;
    }
    customSky.value = toRgba(fromHex(choices.sky));
    customSky.open();
  };

  const showSky = () => {
    const isListedSky = SKIES.some(([, value]) => value === choices.sky);

    sky.value = isListedSky ? choices.sky : CUSTOM_SKY;
    customSky.value = toRgba(fromHex(choices.sky));
    customSky.element.hidden = isListedSky;
  };

  showSky();

  const setLevels = (lods: NonNullable<ViewerModel['hlod']>['lods']) => {
    levels.replaceChildren(
      ...(lods.length
        ? lods.map((lod, at) => new Option(describeLevel(lod, at), String(at)))
        : [new Option('LOD', '')]),
    );
    const kept = getKeptLevel(lods.length, pickedLevel);

    levels.value = lods.length ? String(kept ?? lods.length - 1) : '';
    levels.hidden = lods.length < 2;
    choices.lod = kept;
  };

  setLevels([]);

  return {
    basicControls: [bones],
    settingsControls: [names, model, textures, boxes, grid, levels, house, customHouse.element, sky, customSky.element],
    choices,
    setModel: (shown, showsBareSkeleton = false) => {
      const meshes = shown?.meshes ?? [];

      boxCount = shown?.boxes.length ?? 0;
      bones.hidden = !shown?.skeleton;
      names.hidden = !shown?.skeleton;
      model.hidden = !meshes.length;
      textures.hidden = !meshes.length;
      house.hidden = !hasHouseColour(shown);
      customHouse.element.hidden = house.hidden || house.value !== CUSTOM_HOUSE_COLOUR;
      if (shown?.playerColours?.length) {
        setPlayerColours(shown.playerColours);
      }
      boxes.hidden = !boxCount;
      if (isShowingBones(pickedBones, shown, showsBareSkeleton) !== choices.showBones) {
        toggleBones();
      }
      setLevels(shown?.hlod?.lods ?? []);
    },
    toggleBones: pickBones,
    getState: () => ({ ...choices, houseChoice: house.value }),
    setState: (state) => {
      const buttons = [
        [bones, 'showBones'],
        [names, 'showBoneNames'],
        [model, 'showMeshes'],
        [textures, 'showTextures'],
        [boxes, 'showBoxes'],
        [grid, 'showGrid'],
      ] as const;

      for (const [button, key] of buttons) {
        choices[key] = state[key];
        button.setAttribute('aria-pressed', String(state[key]));
      }
      choices.sky = state.sky;
      showSky();
      choices.houseColour = state.houseColour;
      if ([...house.options].some((option) => option.value === state.houseChoice)) {
        house.value = state.houseChoice;
      }
      if (state.houseColour && house.value === CUSTOM_HOUSE_COLOUR) {
        customHouse.value = toRgba(state.houseColour);
      }
      customHouse.element.hidden = house.hidden || house.value !== CUSTOM_HOUSE_COLOUR;
      if (state.lod === undefined || [...levels.options].some((option) => option.value === String(state.lod))) {
        choices.lod = state.lod;
        levels.value = state.lod === undefined ? (levels.options[levels.options.length - 1]?.value ?? '') : String(state.lod);
      }
    },
  };
};
