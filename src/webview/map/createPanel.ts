import { MAX_BASE_HEIGHT, checkMapSize } from '../../formats/map/mapBuilder';
import { MAX_MAP_CELLS, WORLDBUILDER_BORDER, WORLDBUILDER_MAP_CELLS } from '../../formats/map/mapCheck';
import { MAX_SKIRMISH_PLAYERS } from '../../formats/map/mapSides';
import { DEFAULT_BASE_SETUP, SETUP_GAMES, SIZE_CHIPS, checkBaseSetup, formatPlayableSize, readBaseSetup, toGenerationBase, type BaseSetup } from '../../game/mapgen/baseSetup';
import type { GeneratorPreview } from '../../game/mapgen/generatorBackend';
import { START_LAYOUTS } from '../../game/mapgen/generatorSettings';
import { applyBiomeRules, getBiomeWeather } from '../../game/mapgen/biomeChoices';
import { createBiomePicker } from './biomePicker';
import type { ArchetypeId } from '../../game/mapgen/archetypes/archetypeTypes';
import { ARCHETYPE_CARDS, pickArchetype, resolvePanelSettings, type PanelSettings } from '../../game/mapgen/panelGenerator';
import {
  OPTION_FIELDS,
  formatOptionValue,
  getOptionChoice,
  getResolvedValue,
  readChoiceValue,
  setOptionChoice,
  toChoiceValue,
  type OptionField,
  type OptionGroup,
} from '../../game/mapgen/optionFields';
import { applyPreset, type GeneratorPreset } from '../../game/mapgen/generatorPresets';
import { element } from '../shared/element';
import { createFieldRow, createNumberField, createSelect } from './createFields';
import type { PreviewReply, PreviewRequest, PreviewWorkerMessage } from './generator/generatorProtocol';
import { PLAYER_COLOURS, drawPlanPreview, drawPreview } from './generator/previewDraw';
import { runPlanPreview, runPreview, takeCatalogue, takeUsageTable } from './generator/previewRun';
import { startPreviewWorkerOnce } from './generator/startPreviewWorker';
import type { CreateGeneratorMessage, FromMapPage, MapToPage } from './protocol';
import type { TexturePicker } from './texturePicker';
import { l10n } from '../../core/l10n';
import { startWorker } from '../shared/startWorker';
import { listSketchStarts, type LayoutSketch } from '../../game/mapgen/sketch/layoutSketch';
import { createSketchSection } from './sketchSection';

const REBUILD_DELAY = 300;

const PREVIEW_DELAY = 150;

const NO_PRESET = '';

const OPTION_GROUPS: readonly OptionGroup[] = ['Layout', 'Land', 'Water'];

const PLAYER_CHOICES = Array.from({ length: MAX_SKIRMISH_PLAYERS + 1 }, (_, count) => ({
  value: count,
  label: count === 0 ? l10n.t('0: a world without starts') : count === 1 ? l10n.t('1: campaign or fun map') : String(count),
}));

const CARD_ICONS: Readonly<Record<ArchetypeId | 'random', string>> = {
  riverValley: '<path d="M2 20h10l4-4h8l4 4h10" /><path d="M18 2c-4 6 6 10 2 16s-6 8-2 14" stroke-width="2.5" />',
  highlandPlateaus: '<path d="M2 26h8v-6h6v-6h8v6h6v6h8" /><path d="M14 8h12" />',
  lakeBasin: '<circle cx="20" cy="14" r="11" /><ellipse cx="20" cy="14" rx="5" ry="4" stroke-width="2.5" />',
  openSteppe: '<path d="M2 22h36" /><path d="M8 22v-4h6v4M26 22v-5h5v5" />',
  mountainPass: '<path d="M2 26l8-18 6 12" /><path d="M24 20l6-12 8 18" /><path d="M16 20h8" stroke-width="2.5" />',
  coastAndIsles: '<path d="M2 18c4-2 6 2 10 0s6 2 10 0 6 2 10 0 4 2 6 0" /><path d="M8 14c0-6 10-8 12-2M24 12c2-5 8-5 9 0" />',
  forestRealm: '<path d="M8 24v-4M8 20l-5 0 5-10 5 10zM20 24v-4M20 20l-6 0 6-14 6 14zM32 24v-4M32 20l-5 0 5-10 5 10z" />',
  random: '<rect x="12" y="4" width="16" height="20" rx="3" /><circle cx="16" cy="9" r="1" fill="currentColor" /><circle cx="20" cy="14" r="1" fill="currentColor" /><circle cx="24" cy="19" r="1" fill="currentColor" />',
};

export interface CreatePanelHost {
  post(message: FromMapPage): void;
  createTexturePicker(onPick: (name: string) => void): TexturePicker;
  showPreview(canvas: HTMLCanvasElement | undefined): void;
  showSketchBoard(board: HTMLElement | undefined): void;
  getMapSize(): { width: number; height: number; border: number } | undefined;
  lockViewSwitch(isLocked: boolean): void;
  announce(text: string): void;
  workerSource?: string;
  showCatalogue(): void;
}

export interface CreatePanel {
  readonly element: HTMLElement;
  receive(message: Extract<MapToPage, { kind: 'createState' | 'createMapCache' | 'createGenerator' | 'createPresets' | 'createDone' | 'createSketchImage' }>): void;
  setActive(isActive: boolean): void;
  refresh(): void;
}

const withSketch = (settings: PanelSettings, sketch: LayoutSketch | undefined): PanelSettings => {
  const next = { ...settings, sketch };

  if (!sketch) {
    delete next.sketch;
  }
  return next;
};

export const createCreatePanel = (host: CreatePanelHost): CreatePanel => {
  const root = element('section', undefined, 'create-panel');
  let setup: BaseSetup = DEFAULT_BASE_SETUP;
  let isUntitled = false;
  let isGenerationOn = false;
  let isGenerated = false;
  let isActive = false;
  let generator: CreateGeneratorMessage | undefined;
  let settings: PanelSettings | undefined;
  let rebuildTimer: ReturnType<typeof setTimeout> | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let worker: Worker | undefined;
  let latest = 0;
  let running: number | undefined;
  let waiting: PreviewRequest | undefined;
  let isPreviewShown = false;
  let lastPreview: GeneratorPreview | undefined;
  let generatedAt = 0;
  const canvas = element('canvas', undefined, 'create-preview');
  let keptSketch: LayoutSketch | undefined;

  canvas.id = 'createPreview';
  root.id = 'create';
  root.hidden = true;

  const base = element('details', undefined, 'create-section');
  const width = createNumberField(1, MAX_MAP_CELLS, 10);
  const length = createNumberField(1, MAX_MAP_CELLS, 10);
  const square = element('button', undefined, 'create-link');
  const chips = element('div', undefined, 'create-chips');
  const border = createNumberField(0, Math.floor(MAX_MAP_CELLS / 2));
  const playable = element('div', undefined, 'create-readout muted');
  const sizeNote = element('div', undefined, 'create-note');
  const height = createNumberField(0, Math.floor(MAX_BASE_HEIGHT));
  const players = createSelect(PLAYER_CHOICES);
  const layout = createSelect(START_LAYOUTS);
  const weather = createSelect([
    { value: 0, label: l10n.t('Normal') },
    { value: 1, label: l10n.t('Snowy') },
  ]);
  const game = createSelect(SETUP_GAMES);
  const preview = element('input');
  let isSquare = true;
  const texturePicker = host.createTexturePicker((name) => {
    setup = { ...setup, baseTexture: name };
    scheduleRebuild();
  });
  const layoutTitle = l10n.t('Where the starts stand: the corners, a ring, two facing lines or anywhere far enough apart');
  const layoutRow = createFieldRow(l10n.t('Start layout'), layout, layoutTitle);

  base.open = true;
  square.type = 'button';
  square.title = l10n.t('Keep the map square: the length follows the width');
  square.setAttribute('aria-label', l10n.t('Keep square'));
  square.innerHTML =
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.5 2.5 0 013.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 01-3.5-3.5L5.5 8"/></svg>';
  for (const chip of SIZE_CHIPS) {
    const button = element('button', `${chip.label} ${chip.size}`, 'create-chip');

    button.type = 'button';
    button.title = l10n.t('{0} × {1} cells, the border included', chip.size, chip.size);
    button.onclick = () => {
      setup = { ...setup, width: chip.size, length: chip.size };
      showSetup();
      scheduleRebuild();
    };
    chips.append(button);
  }
  preview.type = 'checkbox';
  base.append(
    element('summary', l10n.t('Base setup')),
    createFieldRow(
      l10n.t('Width'),
      width,
      l10n.t("Cells across, the border included; up to {0}, past WorldBuilder's {1} with a warning, as the game may have trouble with a larger map", MAX_MAP_CELLS, WORLDBUILDER_MAP_CELLS),
    ),
    createFieldRow(l10n.t('Length'), element('span', undefined, 'create-inline'), l10n.t('Cells down, the border included')),
    chips,
    createFieldRow(l10n.t('Border'), border, l10n.t('Cells of border on each side, outside the playable area; WorldBuilder makes up to {0}', WORLDBUILDER_BORDER)),
    playable,
    sizeNote,
    createFieldRow(l10n.t('Base texture'), texturePicker.element, l10n.t('The terrain.ini Terrain type the whole ground is laid with; the first grass whose texture reads when none is picked')),
    createFieldRow(l10n.t('Base height'), height, l10n.t('Height of the flat ground in world units, 0 to {0}', Math.floor(MAX_BASE_HEIGHT))),
    createFieldRow(l10n.t('Players'), players, l10n.t('0 for a world without starts, 1 for a campaign or fun map, 2 and more for skirmish, each with a start and a skirmish player; the skirmish lobby picks the teams')),
    layoutRow,
    createFieldRow(l10n.t('Weather'), weather, l10n.t('WorldInfo\'s weather: snowy draws snow-covered models where they have them')),
    createFieldRow(l10n.t('Game'), game, l10n.t('The game whose INI decides the factions, the textures and the generator\'s objects')),
    createFieldRow(l10n.t('Write preview'), preview, '<name>_art.tga beside the map, the picture the skirmish setup screen shows'),
  );
  base.querySelector('.create-inline')!.append(length, square);

  const generation = element('details', undefined, 'create-section');
  const toggle = element('input');
  const toggleRow = element('label', undefined, 'create-toggle');
  const body = element('div', undefined, 'create-generation');
  const controls = element('fieldset', undefined, 'create-controls');
  const loading = element('div', undefined, 'create-note');
  const catalogueLink = element('button', l10n.t('Generation catalogue…'));
  const existingNote = element('div', l10n.t('Generate replaces this whole map: terrain, water, objects, scripts, players, teams and areas. Undo brings it back.'), 'create-note warning');
  const cards = element('div', undefined, 'create-cards');
  const presetSelect = element('select');
  const savePreset = element('button', l10n.t('Save…'));
  const deletePreset = element('button', l10n.t('Delete'));
  const seed = createNumberField(0, 0xffffffff);
  const dice = element('button', undefined, 'create-dice');
  const lock = element('input');
  const biomePicker = createBiomePicker((id) => {
    if (!settings) {
      return;
    }
    settings = { ...settings, biomes: applyBiomeRules(settings.biomes, id) };
    const snowy = getBiomeWeather(settings.biomes);

    if (snowy !== setup.weather) {
      setup = { ...setup, weather: snowy };
      showSetup();
      if (isUntitled) {
        host.post({ kind: 'createSetup', setup });
      }
    }
    onSettingChange();
  });
  const groups = element('div');
  const sketchSection = createSketchSection({
    onChange: (sketch) => {
      keptSketch = sketch;
      host.post({ kind: 'createSketch', sketch });
      if (!settings) {
        return;
      }
      settings = withSketch(settings, sketch);
      const count = sketch ? listSketchStarts(sketch).length : 0;

      if (count && count !== setup.players) {
        setup = { ...setup, players: count };
        if (isUntitled) {
          host.post({ kind: 'createSetup', setup });
        }
      }
      showSetup();
      readSettings();
      showSettings();
      schedulePreview();
    },
    post: (message) => host.post(message),
    announce: (text) => host.announce(text),
    getPreview: () => (lastPreview ? { canvas, border: lastPreview.border } : undefined),
    showBoard: (board) => host.showSketchBoard(board),
  });
  const showPlan = element('input');
  const showFarms = element('input');
  const showPreviewButton = element('button', l10n.t('Show preview'));
  const generate = element('button', l10n.t('Generate'), 'primary');
  const regenerate = element('button', l10n.t('Regenerate'));
  const farmSummary = element('div', undefined, 'create-readout');
  const status = element('div', undefined, 'create-readout muted');
  const quality = element('div', l10n.t('Preview: quick, without erosion; Generate refines the mountains.'), 'create-readout muted');
  const report = element('div', undefined, 'create-report');
  const rulesNote = element('div', undefined, 'create-readout muted');

  toggle.type = 'checkbox';
  toggle.id = 'createGenerate';
  toggleRow.append(toggle, l10n.t(' Generate terrain'));
  toggleRow.title = l10n.t('Generate the map\'s terrain, water, forests and details from a seed, in place of the flat ground');
  generation.open = true;
  cards.id = 'createArchetypes';
  cards.setAttribute('role', 'radiogroup');
  cards.setAttribute('aria-label', l10n.t('Map type'));
  presetSelect.id = 'createPreset';
  catalogueLink.id = 'createCatalogue';
  catalogueLink.title = l10n.t('The terrain types and objects generation lays, and your list of additions and exclusions, in the objects panel');
  catalogueLink.onclick = () => host.showCatalogue();
  loading.id = 'createLoading';
  loading.setAttribute('role', 'status');
  for (const button of [catalogueLink, savePreset, deletePreset, dice, showPreviewButton, generate, regenerate]) {
    button.type = 'button';
  }
  savePreset.title = l10n.t('Save the map type, its options, the biomes and the layout sketch as a preset; never the seed, size or players');
  deletePreset.title = l10n.t('Delete this saved preset');
  dice.title = l10n.t('A new random seed');
  dice.setAttribute('aria-label', l10n.t('New seed'));
  dice.innerHTML =
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><circle cx="5.5" cy="5.5" r="0.8" fill="currentColor"/><circle cx="10.5" cy="10.5" r="0.8" fill="currentColor"/><circle cx="8" cy="8" r="0.8" fill="currentColor"/></svg>';
  lock.type = 'checkbox';
  lock.id = 'createSeedLock';
  showPlan.type = 'checkbox';
  showPlan.id = 'createShowPlan';
  showPlan.checked = true;
  showFarms.type = 'checkbox';
  showFarms.id = 'createShowFarms';
  showFarms.checked = true;
  generate.id = 'createGenerateButton';
  generate.title = l10n.t('Generate the full map into this editor as one undo step');
  regenerate.id = 'createRegenerate';
  regenerate.title = l10n.t('A new seed, unless it is locked, and Generate again');
  showPreviewButton.title = l10n.t('Show the preview over the map, or the map');

  const seedRow = element('div', undefined, 'create-inline');
  const lockLabel = element('label', undefined, 'create-lock');

  lockLabel.append(lock, l10n.t(' Lock'));
  lockLabel.title = l10n.t('Keep the seed when Regenerate rolls a new one');
  seedRow.append(seed, dice, lockLabel);

  const presetRow = element('div', undefined, 'create-inline');

  presetRow.append(presetSelect, savePreset, deletePreset);

  const planLabel = element('label', undefined, 'create-toggle');
  const farmsLabel = element('label', undefined, 'create-toggle');

  planLabel.append(showPlan, l10n.t(' Show plan'));
  planLabel.title = l10n.t('The region plan over the ground: each region in its role\'s colour, tinted by its player, darker the lower its layer; the rims by style, the routes dashed and the ramps in orange');
  farmsLabel.append(showFarms, l10n.t(' Show farm spots'));
  farmsLabel.title = l10n.t('Every spot a farm may take by the game\'s claim rule, on every layer, in its player\'s colour');

  const actions = element('div', undefined, 'create-actions');

  actions.append(generate, regenerate, showPreviewButton);
  const linkRow = element('div', undefined, 'create-inline');

  linkRow.append(catalogueLink);
  body.append(loading, existingNote, linkRow, controls);
  controls.append(
    cards,
    sketchSection.element,
    createFieldRow(l10n.t('Preset'), presetRow, l10n.t('Built-in presets and your own; a preset sets the map type, its options and the biomes')),
    createFieldRow(l10n.t('Seed'), seedRow, l10n.t('The same settings and seed make the same map')),
    groups,
    planLabel,
    farmsLabel,
    farmSummary,
    actions,
    status,
    quality,
    report,
    rulesNote,
  );
  generation.append(element('summary', l10n.t('Generation')), toggleRow, body);

  const foot = element('div', undefined, 'create-foot');
  const saveTo = element('button', l10n.t('Save to folder or archive…'));

  saveTo.type = 'button';
  saveTo.id = 'createSaveTo';
  saveTo.title = l10n.t('Save the map under a name into a folder or a mod archive (Ctrl+Shift+S)');
  const cacheRow = element('label', undefined, 'create-toggle');
  const addToCache = element('input');

  addToCache.type = 'checkbox';
  addToCache.id = 'createAddToMapCache';
  addToCache.checked = true;
  cacheRow.append(addToCache, ' ', l10n.t('Add to the map cache'));
  cacheRow.title = l10n.t('Write the map into MapCache.ini in the archive or folder it goes to, a copy of the one the game loads now, so the game lists it');
  addToCache.onchange = () => host.post({ kind: 'createMapCache', addToMapCache: addToCache.checked });
  saveTo.onclick = () => host.post({ kind: 'saveMapTo' });
  foot.append(
    saveTo,
    cacheRow,
    element('div', l10n.t('The game lists the maps of archives and the game folder from MapCache.ini; it caches the maps of its user data folder itself, so they need no entry.'), 'create-readout muted'),
  );
  root.append(base, generation, foot);

  const cardButtons = ARCHETYPE_CARDS.map((card) => {
    const button = element('button', undefined, 'create-card');

    button.type = 'button';
    button.dataset.archetype = card.id;
    button.setAttribute('role', 'radio');
    button.title = card.id === 'random' ? card.summary : l10n.t('{0}; for {1} to {2} players', card.summary, card.players[0], card.players[1]);
    button.innerHTML = `<svg viewBox="0 0 40 28" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${CARD_ICONS[card.id]}</svg>`;
    button.append(element('span', card.label, 'create-card-name'), element('span', card.summary, 'create-card-summary'));
    button.onclick = () => {
      if (settings) {
        settings = { ...settings, archetype: card.id };
        onSettingChange();
      }
    };
    return button;
  });

  cards.append(...cardButtons);
  cards.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const at = cardButtons.findIndex((button) => button.getAttribute('aria-checked') === 'true');

    if (!step) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const next = cardButtons[(at + step + cardButtons.length) % cardButtons.length];

    next.click();
    next.focus();
  });

  const optionSelects = new Map<OptionField, HTMLSelectElement>();
  const groupSummaries = new Map<OptionGroup, HTMLElement>();
  const group = (title: string, rows: HTMLElement[], isOpen = false) => {
    const section = element('details', undefined, 'create-group');
    const summary = element('summary', title);

    section.open = isOpen;
    section.append(summary, ...rows);
    return { section, summary };
  };

  for (const name of OPTION_GROUPS) {
    const rows = OPTION_FIELDS.filter((field) => field.group === name).map((field) => {
      const select = element('select');

      select.dataset.option = field.key;
      select.addEventListener('change', () => {
        if (settings) {
          settings = setOptionChoice(settings, field.key, readChoiceValue(select.value));
          onSettingChange();
        }
      });
      optionSelects.set(field, select);
      return createFieldRow(field.label, select, l10n.t('{0}. Auto takes the map type\'s value, Random draws one from the seed', field.title));
    });
    const { section, summary } = group({ Layout: l10n.t('Layout'), Land: l10n.t('Land'), Water: l10n.t('Water') }[name], rows, name === 'Layout');

    groupSummaries.set(name, summary);
    groups.append(section);
  }
  groups.append(
    group(l10n.t('Climate'), [
      createFieldRow(
        l10n.t('Biomes'),
        biomePicker.element,
        l10n.t(
          'Up to three biomes the ground is painted and dressed with, by climate: the cold ones on the heights, the wet ones by the water, the first round the bases; a biome is laid between two that pair poorly. None chosen leaves them to the map type',
        ),
      ),
    ]).section,
  );

  const showSetup = () => {
    width.value = String(setup.width);
    length.value = String(setup.length);
    border.value = String(setup.border);
    height.value = String(setup.baseHeight);
    players.value = String(setup.players);
    layout.value = setup.layout;
    weather.value = String(setup.weather);
    game.value = setup.game;
    preview.checked = setup.hasPreview;
    square.setAttribute('aria-pressed', String(isSquare));
    const hasDrawnStarts = !!keptSketch && listSketchStarts(keptSketch).length > 0;

    layoutRow.hidden = setup.players < 2 && !hasDrawnStarts;
    layout.disabled = hasDrawnStarts;
    players.disabled = hasDrawnStarts;
    const symmetrySelect = [...optionSelects].find(([field]) => field.key === 'symmetry')?.[1];

    if (symmetrySelect) {
      symmetrySelect.disabled = hasDrawnStarts;
    }
    layoutRow.title = hasDrawnStarts ? l10n.t('The starts stand where the layout sketch draws them') : layoutTitle;
    showSizeCheck();
  };
  const showSizeCheck = (refusal?: string) => {
    const check = checkBaseSetup(setup);
    const said = refusal ?? check.refusal;

    playable.textContent = l10n.t('Playable {0}', formatPlayableSize(setup));
    sizeNote.textContent = said ?? check.warnings.join('; ');
    sizeNote.classList.toggle('error', !!said);
    sizeNote.classList.toggle('warning', !said && check.warnings.length > 0);
    return !said;
  };
  const readSetup = () => {
    const whole = (input: HTMLInputElement, fallback: number) => (input.value.trim() && Number.isFinite(Number(input.value)) ? Math.round(Number(input.value)) : fallback);

    setup = readBaseSetup(
      {
        ...setup,
        width: whole(width, setup.width),
        length: isSquare ? whole(width, setup.width) : whole(length, setup.length),
        border: whole(border, setup.border),
        baseHeight: Number(height.value),
        players: Number(players.value),
        layout: layout.value,
        weather: Number(weather.value),
        game: game.value,
        hasPreview: preview.checked,
      },
      setup,
    );
  };
  const scheduleRebuild = () => {
    showSetup();
    clearTimeout(rebuildTimer);
    if (!showSizeCheck()) {
      return;
    }
    rebuildTimer = setTimeout(() => host.post({ kind: 'createSetup', setup }), REBUILD_DELAY);
    readSettings();
    showSettings();
    schedulePreview();
  };
  const onSetupInput = () => {
    readSetup();
    if (isSquare) {
      length.value = width.value;
    }
    scheduleRebuild();
  };

  for (const control of [width, length, border, height]) {
    control.addEventListener('input', onSetupInput);
  }
  for (const control of [players, layout, weather, game, preview]) {
    control.addEventListener('change', onSetupInput);
  }
  square.onclick = () => {
    isSquare = !isSquare;
    onSetupInput();
    host.announce(isSquare ? l10n.t('The length follows the width') : l10n.t('The length is set on its own'));
  };

  const getBase = () => {
    const size = isUntitled ? undefined : host.getMapSize();
    const base = toGenerationBase(setup);

    return isUntitled || !size ? base : { ...base, width: size.width, height: size.height, border: size.border };
  };
  const showSettings = () => {
    if (!settings) {
      return;
    }
    const current = settings;
    const resolved = resolvePanelSettings(current);
    const picked = pickArchetype(current);

    seed.value = String(current.seed);
    cardButtons.forEach((button, at) => {
      const card = ARCHETYPE_CARDS[at];
      const isChecked = card.id === current.archetype;

      button.setAttribute('aria-checked', String(isChecked));
      button.tabIndex = isChecked ? 0 : -1;
      button.classList.toggle('unfit', card.id !== 'random' && (current.players < card.players[0] || current.players > card.players[1]));
    });
    cardButtons[ARCHETYPE_CARDS.length - 1].querySelector('.create-card-summary')!.textContent =
      current.archetype === 'random' ? l10n.t('This seed: {0}', ARCHETYPE_CARDS.find((card) => card.id === picked)?.label) : ARCHETYPE_CARDS[ARCHETYPE_CARDS.length - 1].summary;
    for (const [field, select] of optionSelects) {
      const choice = getOptionChoice(current, field.key);
      const value = formatOptionValue(field, current.archetype, getResolvedValue(resolved, field.key));
      const auto = element('option', l10n.t('Auto: {0}', value));
      const random = element('option', choice.mode === 'random' ? l10n.t('Random: {0}', value) : l10n.t('Random'));

      auto.value = 'auto';
      random.value = 'random';
      select.replaceChildren(
        auto,
        random,
        ...field.listValues(current.archetype).map((each) => {
          const item = element('option', each.label);

          item.value = toChoiceValue({ mode: 'set', value: each.value });
          return item;
        }),
      );
      select.value = toChoiceValue(choice);
      if (select.parentElement) {
        select.parentElement.hidden = !field.listValues(current.archetype).length;
      }
      if (select.selectedIndex < 0) {
        select.value = 'auto';
      }
      select.classList.toggle('create-auto', choice.mode === 'auto');
    }
    for (const [name, summary] of groupSummaries) {
      const isChanged = OPTION_FIELDS.some((field) => field.group === name && getOptionChoice(current, field.key).mode !== 'auto');

      summary.classList.toggle('create-group-changed', isChanged);
    }
    biomePicker.setChosen(current.biomes);
    const base = getBase();

    sketchSection.setArea(base.width - 2 * base.border, base.height - 2 * base.border);
  };
  const readSettings = (): PanelSettings | undefined => {
    if (!settings) {
      return undefined;
    }
    const typed = seed.value.trim() ? Math.min(0xffffffff, Math.max(0, Math.floor(Number(seed.value) || 0))) : settings.seed;

    settings = { ...settings, ...getBase(), seed: typed };
    return settings;
  };

  const showGeneration = () => {
    loading.textContent = !generator
      ? l10n.t('Reading the generator\'s lists…')
      : generator.isShipped
        ? l10n.t('Previewing with the shipped lists while the load order\'s rules, objects and catalogue are read…')
        : '';
    loading.hidden = !loading.textContent;
    controls.disabled = !generator;
    toggle.checked = isGenerationOn;
    body.hidden = !isGenerationOn;
    base.hidden = !isUntitled;
    existingNote.hidden = isUntitled;
    generate.disabled = !generator;
    regenerate.disabled = !generator;
    showPreviewButton.textContent = isPreviewShown ? l10n.t('Show map') : l10n.t('Show preview');
    showPreviewButton.disabled = !lastPreview;
    host.showPreview(isActive && isGenerationOn && isPreviewShown ? canvas : undefined);
    host.lockViewSwitch(isUntitled && isGenerationOn && !isGenerated);
  };

  const showFarmSummary = (result: GeneratorPreview) => {
    const total = result.farmSpots.owners.length;

    farmSummary.replaceChildren(
      element('span', l10n.t('Farm spots {0}', total)),
      ...result.farmCounts.map((count, at) => {
        const chip = element('span', l10n.t(' · P{0} {1}', at + 1, count), 'create-farm-count');

        chip.style.color = PLAYER_COLOURS[at] ?? '';
        chip.title = l10n.t('Player {0}\'s farm room: spots in its own regions its units reach', at + 1);
        return chip;
      }),
    );
  };

  const drawLast = () => {
    if (lastPreview) {
      drawPreview(canvas, lastPreview, { farmRadius: showFarms.checked ? generator?.rules.farmRadius : undefined, isPlanShown: showPlan.checked });
    }
  };

  const sendLists = () => {
    if (worker && generator) {
      worker.postMessage({ kind: 'lists', table: generator.usage, catalogue: generator.catalogue } satisfies PreviewWorkerMessage);
    }
  };

  const postNext = () => {
    running = undefined;
    if (waiting && worker) {
      running = waiting.id;
      worker.postMessage(waiting satisfies PreviewWorkerMessage);
      waiting = undefined;
    }
  };

  const takePreview = (result: PreviewReply) => {
    const isFinal = !('stage' in result);

    if (isFinal && result.id === running) {
      postNext();
    }
    if (result.id !== latest) {
      return;
    }
    if ('error' in result) {
      status.textContent = l10n.t('The preview failed: {0}', result.error);
      return;
    }
    if ('stage' in result) {
      drawPlanPreview(canvas, result);
      status.textContent = l10n.t('Plan ready; making the terrain…');
      return;
    }
    lastPreview = result;
    drawLast();
    sketchSection.takePreview();
    showFarmSummary(result);
    if (result.id <= generatedAt) {
      showGeneration();
      return;
    }
    report.textContent = result.report;
    report.classList.toggle('warning', !result.isValid);
    status.textContent = l10n.t('Preview in {0} ms{1}', Math.round(result.time), worker ? '' : l10n.t(' (on the page)'));
    showGeneration();
  };

  const runOnPage = (request: PreviewRequest) => {
    setTimeout(() => {
      try {
        const plan = runPlanPreview(request);

        if (plan) {
          takePreview({ ...plan, stage: 'plan' });
        }
      } catch {
      }
      setTimeout(() => {
        try {
          takePreview(runPreview(request));
        } catch (error) {
          takePreview({ id: request.id, error: error instanceof Error ? error.message : String(error) });
        }
      }, 0);
    }, 0);
  };

  const ensureWorker = startPreviewWorkerOnce(
    () => startWorker(host.workerSource),
    (started) => {
      worker = started;
      started.onmessage = (event: MessageEvent<PreviewReply>) => takePreview(event.data);
      started.onerror = () => {
        worker = undefined;
        running = undefined;
        void requestPreview();
      };
      sendLists();
    }
  );

  const requestPreview = async () => {
    const read = readSettings();

    if (!read || !generator || !isGenerationOn) {
      return;
    }
    const refusal = checkMapSize(read.width, read.height, read.border).refusal;

    if (refusal) {
      status.textContent = l10n.t('No preview: {0}', refusal);
      return;
    }
    const request: PreviewRequest = { id: ++latest, settings: read, rules: generator.rules, world: { objects: generator.objects, budget: generator.budget } };

    status.textContent = Math.max(read.width, read.height) > WORLDBUILDER_MAP_CELLS ? l10n.t('Making the preview… a map this large takes a minute or more') : l10n.t('Making the preview…');
    await ensureWorker();
    if (worker) {
      waiting = request;
      if (running === undefined) {
        postNext();
      }
    } else {
      runOnPage(request);
    }
  };

  const schedulePreview = (isShown = true) => {
    if (!isGenerationOn || !generator) {
      return;
    }
    isPreviewShown ||= isShown;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => void requestPreview(), PREVIEW_DELAY);
  };

  const onSettingChange = () => {
    if (presetSelect.value) {
      presetSelect.value = NO_PRESET;
      deletePreset.disabled = true;
    }
    readSettings();
    showSettings();
    schedulePreview();
  };

  seed.addEventListener('change', () => {
    readSettings();
    showSettings();
    schedulePreview();
  });
  dice.onclick = () => {
    seed.value = String(crypto.getRandomValues(new Uint32Array(1))[0]);
    readSettings();
    showSettings();
    schedulePreview();
  };
  showPlan.onchange = () => drawLast();
  showFarms.onchange = () => drawLast();
  showPreviewButton.onclick = () => {
    isPreviewShown = !isPreviewShown;
    showGeneration();
  };
  toggle.onchange = () => {
    isGenerationOn = toggle.checked;
    if (!isGenerationOn) {
      sketchSection.closeBoard();
    }
    host.post({ kind: 'createGeneration', isOn: isGenerationOn });
    if (isGenerationOn) {
      schedulePreview();
    } else {
      isPreviewShown = false;
      if (isUntitled && showSizeCheck()) {
        host.post({ kind: 'createSetup', setup });
      }
    }
    showGeneration();
  };
  const runGenerate = () => {
    const read = readSettings();

    if (!read) {
      return;
    }
    generate.disabled = true;
    regenerate.disabled = true;
    report.textContent = l10n.t('Generating…');
    host.post({ kind: 'createGenerate', settings: read });
  };
  generate.onclick = runGenerate;
  regenerate.onclick = () => {
    if (!lock.checked) {
      seed.value = String(crypto.getRandomValues(new Uint32Array(1))[0]);
    }
    runGenerate();
    showSettings();
    schedulePreview(false);
  };

  const listPresets = (selected = presetSelect.value) => {
    const presets = generator?.presets ?? { builtIn: [], saved: [] };
    const entry = (preset: GeneratorPreset, group: string) => {
      const item = element('option', preset.name);

      item.value = `${group}:${preset.name}`;
      return item;
    };
    const none = element('option', l10n.t('None'));
    const builtIn = element('optgroup');

    none.value = NO_PRESET;
    builtIn.label = l10n.t('Built in');
    builtIn.append(...presets.builtIn.map((preset) => entry(preset, 'builtIn')));
    presetSelect.replaceChildren(none, builtIn);
    if (presets.saved.length) {
      const saved = element('optgroup');

      saved.label = l10n.t('Saved');
      saved.append(...presets.saved.map((preset) => entry(preset, 'saved')));
      presetSelect.append(saved);
    }
    presetSelect.value = [...presetSelect.options].some((each) => each.value === selected) ? selected : NO_PRESET;
    deletePreset.disabled = !presetSelect.value.startsWith('saved:');
  };
  const findPreset = (value: string): GeneratorPreset | undefined => {
    const [group, ...rest] = value.split(':');
    const name = rest.join(':');
    const presets = generator?.presets;

    return (group === 'saved' ? presets?.saved : group === 'builtIn' ? presets?.builtIn : [])?.find((preset) => preset.name === name);
  };

  presetSelect.addEventListener('change', () => {
    const chosen = findPreset(presetSelect.value);

    deletePreset.disabled = !presetSelect.value.startsWith('saved:');
    if (chosen && settings) {
      settings = { ...applyPreset(settings, chosen), ...getBase() };
      keptSketch = settings.sketch;
      sketchSection.setSketch(settings.sketch);
      host.post({ kind: 'createSketch', sketch: settings.sketch });
      showSettings();
      schedulePreview();
    }
  });
  savePreset.onclick = () => {
    const read = readSettings();

    if (read) {
      host.post({ kind: 'createPresetSave', settings: read });
    }
  };
  deletePreset.onclick = () => {
    const chosen = presetSelect.value.startsWith('saved:') ? findPreset(presetSelect.value) : undefined;

    if (chosen) {
      host.post({ kind: 'createPresetDelete', name: chosen.name });
    }
  };

  const fillBiomes = () => {
    biomePicker.setChoices(generator?.biomes ?? []);
    sketchSection.setBiomes(generator?.biomes ?? []);
  };

  showSetup();
  showGeneration();

  return {
    element: root,
    receive(message) {
      if (message.kind === 'createState') {
        addToCache.checked = message.addToMapCache !== false;
        setup = message.setup;
        isUntitled = message.isUntitled;
        isGenerationOn = message.isGenerationOn;
        isGenerated = message.isGenerated;
        if (message.settings) {
          settings = message.settings;
        }
        keptSketch = sketchSection.isDrawing() ? keptSketch : (message.sketch ?? keptSketch);
        if (settings) {
          settings = withSketch(settings, keptSketch);
        }
        sketchSection.setSketch(keptSketch);
        isSquare = setup.width === setup.length;
        showSetup();
        showSizeCheck(message.refusal);
        texturePicker.refresh();
        readSettings();
        showSettings();
        showGeneration();
        schedulePreview(false);
      } else if (message.kind === 'createMapCache') {
        addToCache.checked = message.addToMapCache;
      } else if (message.kind === 'createGenerator') {
        const isFirst = !generator;

        generator = message;
        takeUsageTable(message.usage);
        takeCatalogue(message.catalogue);
        sendLists();
        settings ??= withSketch({ ...message.defaults, ...getBase(), seed: crypto.getRandomValues(new Uint32Array(1))[0] }, keptSketch);
        rulesNote.textContent = `${message.label} · ${message.rulesNote}`;
        fillBiomes();
        listPresets(isFirst ? NO_PRESET : undefined);
        readSettings();
        showSettings();
        showGeneration();
        schedulePreview();
      } else if (message.kind === 'createPresets') {
        if (generator) {
          generator = { ...generator, presets: message.presets };
        }
        listPresets(message.selected ? `saved:${message.selected}` : undefined);
      } else if (message.kind === 'createSketchImage') {
        sketchSection.takeImage(message.name, message.bytes);
      } else if (message.kind === 'createDone') {
        report.textContent = message.report;
        report.classList.toggle('warning', !message.isGenerated);
        if (message.isGenerated) {
          isPreviewShown = false;
          generatedAt = latest;
        }
        showGeneration();
        host.announce(message.isGenerated ? l10n.t('Map generated') : message.report);
      }
    },
    setActive(next) {
      isActive = next;
      root.hidden = !next;
      if (!next) {
        sketchSection.closeBoard();
      }
      showGeneration();
    },
    refresh() {
      texturePicker.refresh();
    },
  };
};
