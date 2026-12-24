import { listenForSketchBoardKeys } from './sketchBoard';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { getMapCliffClass } from '../../game/terrain/cellCliff';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { describeError } from '../../core/errors';
import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { hideNotice, showNotice } from '../shared/noticeBar';
import type { MapActions } from './actions';
import { cancelDrag, getSelectTargetAt2d, listenToCanvas, takeAxisKey2d, viewport2d } from './canvasInput';
import { buildRelief, draw, project, setToolPainter } from './draw';
import { canvas } from './elements';
import { showInfo } from './infoPanel';
import { createScriptsTool } from './scripts/scriptsTool';
import { openMenu } from '../shared/popupMenu';
import { paintScriptPicture } from './scripts/scriptHighlights';
import { setScriptOpener } from './scriptReferences';
import { getBuildRules, getMapCheckReport, getRoadLimits, noteTerrainChanged, noteTerrainTexture, receiveCheckFacts, showMapCheckChip } from './mapCheckView';
import { isOnControl, isTyping } from './mapKeys';
import { getObjectName, getOwner, isStart, isWaypoint } from './mapModel';
import { describeSelection, getLastSelected, listSelected, parseThingId, pruneSelection, toAreaId, toObjectId } from './mapSelection';
import type { MapThingId } from './mapSelection';
import { fitToolToView, formatToolTitle, getTool, getToolTab, isToolShown } from './mapTools';
import type { MapToolId, ToolContext } from './mapTools';
import { READ_ONLY_NOTICE, awaitedEdits, sendEdit, vscode } from './messaging';
import { setMode, watchMode } from './modes';
import { setTemplateNames } from './objectDetails';
import { showInspector } from './inspector';
import { receiveWaterChoices } from './waterInspector';
import { createOutliner } from './outliner';
import { getThingCentre } from './outlinerModel';
import { pairRoadSegments } from '../../game/terrain/roadMesh';
import { RENAME_FIELD_CLASS } from './renameField';
import { deleteSelected, runSelectKey, settlePendingAdditions } from './objectEdits';
import { info, objectDetails, objectList } from './elements';
import type { MapToPage, PlaygroundRequest, TerrainView } from './protocol';
import { state } from './state';
import { announce } from './statusRegion';
import { createToolRouter, getPageKeyAction } from './toolRouter';
import type { ToolHandler } from './toolRouter';
import { createToolStrip } from './toolStrip';
import { closeOptionMenu, isInOpenOptionMenu } from '../shared/createOptionMenu';
import { createSelectOptions } from './selectOptions';
import { createSelectTool3d } from './selectTool3d';
import { createAddToMapRow } from './addToMap';
import { createPreviewSettings, readKeptSettings } from '../shared/createPreviewSettings';
import {
  AREA_NAME_MODES,
  LABEL_SECTION,
  LABEL_SETTINGS,
  LAYER_GROUPS,
  LAYER_LABELS,
  LAYER_SECTION,
  LAYER_SETTINGS,
  VIEW_LAYERS,
  describeForcedLayers,
  getShownLayers,
  isLayerForced,
  seedMarkersLayer,
} from './layerSettings';
import { createAreaOptions, createWaypointOptions } from './editToolOptions';
import { receiveMapStrings } from './settingsSection';
import { createAreaTool } from './areaTool';
import { createWaypointTool } from './waypointTool';
import { createMapOverlays3d } from './mapOverlays3d';
import { pickArea, readPickSource } from './toolViewport';
import type { ToolViewport } from './toolViewport';
import { buildLinkToggle } from './waypointEdits';
import { paintAreaTool, paintLinkDrag, type GroundProjection, type TraceLine } from './editPaint';
import type { CheckMenuItem } from './checkMenu';
import type { MapLayers } from './state';
import { createTerrainScene, getFallbackColour } from './terrainScene';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { createClassWidths, planClassAdds } from './brush/classWidths';
import { createTexturePaint } from './brush/texturePaint';
import { createCliffFacePaint } from './brush/cliffFacePaint';
import { createEdgeSoftenPaint } from './brush/edgeSoftenPaint';
import { getAddedCliffTexturePatch, getCliffTexturePatch } from './brush/terrainSculpt';
import { createTexturePicker, describeAddRefusal, listTextureBrushes } from './texturePicker';
import type { TexturePickerHost } from './texturePicker';
import { createCreatePanel } from './createPanel';
import { createAutoPaintPopover, type AutoPaintSettings } from './autoPaintPopover';
import { createTerrainEdits } from './terrainEdits';
import { createTerrainOverlay } from './terrainOverlay';
import { createDebugView } from './debugView';
import { createTerrainTool } from './terrainTool';
import { createTerrainToolOptions } from './terrainToolOptions';
import { attachCursorPass, paintCursor2d } from './brush/brushCursor';
import type { TerrainScene, TerrainView3d } from './terrainScene';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT } from '../../formats/map/mapTerrain';
import type { TerrainRect } from '../../formats/map/mapTerrain';
import { createPlaygroundPass } from './playgroundPass';
import { createObjectParticlePass, type ObjectParticlePass } from './objectParticlePass';
import { createLivingMap } from './livingMap';
import { getUnitCombat } from './playgroundOrders';
import type { PlaygroundPass } from './playgroundPass';
import { createPlaygroundPanel } from './playgroundPanel';
import { createOpen3dRequest } from './open3dRequest';
import { attachBarToggles } from './barToggles';
import { PANEL_SECTION, PANEL_SETTINGS, createLayoutStore, getEscapeStep } from './barLayout';
import { createCheckMenu } from './checkMenu';
import { createStateSlot } from '../shared/createStateSlot';
import { loadEffects, playground, receivePlayground } from './playgroundStore';
import { readKeptPlayground, toKeptPlayground } from './playgroundKeep';
import { createEditAids } from './editAids';
import { addSelectedThings, createEditControls, formatThings, listHideLockItems } from './editMenus';
import { indexHideLock, isAreaPickable, isObjectPickable } from './hideLock';
import { createMinimap } from './minimap';
import { createReplaceForm } from './replaceForm';
import { listInAreas, listSimilar } from './selectBy';
import type { TerrainSceneLayers } from './terrainScene';
import { EDGE_RECESS_SCALE, EDGE_RECESS_SHARE, createScatterTool } from './scatterTool';
import { createScatterToolOptions } from './scatterToolOptions';
import { createBrushesSection } from './brushesSection';
import { createCatalogueSection } from './catalogueSection';
import { captureFromPage, getSelectionArea } from './brushCapture';
import { createModelThumbnails } from './modelThumbnails';
import { createTextureThumbnails } from '../shared/textureThumbnails';
import { createTextureImportDialog } from './textureImportDialog';
import { createThumbnailSlots } from './thumbnailSlots';
import { createPalettePanel } from './palettePanel';
import { createHoverPreview } from '../shared/pickerPopup';
import { createTemplatePicker } from './templatePicker';
import type { MapPalette, PaletteEntry } from '../../game/mapbrush/mapPalette';
import { attachGhostPass, paintGhost2d } from './brush/scatterGhost';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import { getGroundHeight } from '../../game/terrain/terrainChunk';
import { OBJECT_PROPERTY_TYPES } from '../../formats/map/objectPropertyTypes';
import { createWaterTool, getWaterHint } from './waterTool';
import { createWaterToolOptions } from './waterToolOptions';
import { paintRiverOutlines, paintWater2d, paintWaterBorders, paintWaterTool } from './waterPaint';
import { createWaterSelect, WATER_SELECT_HINT } from './waterSelect';
import * as hints from './toolHints';
import { listOutlinedRivers, listSelectedWater, listWaterOutlines, toWaterId } from './waterEdits';
import { createRoadTool, getRoadHint } from './roadTool';
import { createRoadToolOptions } from './roadToolOptions';
import { paintRoads2d, paintRoadTool } from './roadPaint';
import { listRoadSegments } from './roadEdits';
import { setRoadInspectorSources } from './roadInspector';
import { l10n } from '../../core/l10n';


const fillList = (id: string, values: readonly string[]) => {
  document.getElementById(id)!.replaceChildren(
    ...values.map((value) =>
      Object.assign(document.createElement('option'), { value }),
    ),
  );
};

listenForSketchBoardKeys();

const stage = document.getElementById('stage')!;
const view2dButton = document.getElementById('view2d') as HTMLButtonElement;
const view3dButton = document.getElementById('view3d') as HTMLButtonElement;
const terrainStatus = document.getElementById('terrainStatus')!;
const renderStatistics = document.getElementById('renderStatsText')!;
const hint = document.getElementById('hint')!;
const toolOptions = document.getElementById('toolOptions')!;
const copyButton = document.createElement('button');
const NO_STATISTICS = l10n.t('Shown while the 3D view is open');
let scene: TerrainScene | undefined;
const heldOverrides = new Map<string, RgbaImage>();
let playgroundPass: PlaygroundPass | undefined;
let objectParticlePass: ObjectParticlePass | undefined;
const terrainEdits = createTerrainEdits({
  getHeights: () => state.heights,
  getTerrain: () => state.terrain,
  post: (message) => vscode.postMessage(message),
  onChange: (rect) => onTerrainDrawn(rect),
  onRefused: (message) => showNotice(message),
});

const onTerrainDrawn = (rect: TerrainRect) => {
  isReliefStale = !!scene;
  if (!scene) {
    state.relief = state.heights && buildRelief(state.heights);
  }
  noteTerrainChanged();
  debugView.noteTerrainChanged();
  terrainOverlay.update(rect);
  scene?.refreshTerrain(rect);
  if (terrainTool.isBusy()) {
    overlays.redraw();
  } else {
    overlays.invalidate();
    minimap.invalidate();
  }
  if (!scene) {
    draw();
  }
};

(window as unknown as { __terrainEdit?: unknown }).__terrainEdit = {
  applyPatch: terrainEdits.apply,
  get pending() {
    return terrainEdits.pending;
  },
};
let isReliefStale = false;
let removeCursorPass: (() => void) | undefined;
let removeGhostPass: (() => void) | undefined;

const terrainOverlay = createTerrainOverlay({ getHeights: () => state.heights, getTerrain: () => state.terrain, getRules: getBuildRules });

const debugView = createDebugView({
  goTo: (x, y) => actions.goToPoint(x, y),
  redraw: () => {
    overlays.invalidate();
    if (!scene) {
      draw();
    }
  },
  applyPatch: (patch, label) => terrainEdits.apply(patch, label),
  openSection: () => openInfoSection('map-debug'),
  softenHardEdges: () => softenMapEdges(),
});

let isTerrainOverlayOn = false;

const showTerrainOverlay = () => {
  const isTerrain = router.tool === 'terrain';

  terrainOverlay.setLook({
    isBuildableShown: isTerrainOverlayOn,
    mode: isTerrain && terrainOptions.values.subTool === 'passability' ? terrainOptions.values.mode : undefined,
    isBorderShown: isTerrain || isTerrainOverlayOn,
  });
  terrainOptions.setOverlay(isTerrainOverlayOn);
  overlays.redraw();
  if (!scene) {
    draw();
  }
};

const toggleTerrainOverlay = () => {
  isTerrainOverlayOn = !isTerrainOverlayOn;
  showTerrainOverlay();
  announce(isTerrainOverlayOn ? l10n.t('Terrain overlay on: cliffs in red, ground a 40 by 40 building cannot stand on in orange') : l10n.t('Terrain overlay off'));
};

let terrainTypes: string[] | undefined;
let isTerrainTypesAsked = false;
let addedTextureName: string | undefined;
let addedTextureArrival: Promise<void> | undefined;
let settleAddedTexture: (() => void) | undefined;

const setAddedTexture = (name: string | undefined) => {
  addedTextureName = name;
  if (name === undefined) {
    settleAddedTexture?.();
    settleAddedTexture = undefined;
    addedTextureArrival = undefined;
  } else {
    addedTextureArrival ??= new Promise((resolve) => (settleAddedTexture = resolve));
  }
};

const classWidths = createClassWidths((names) => vscode.postMessage({ kind: 'prepareTerrainTypes', widths: names, textures: claimTypeImages(names) }));
const askedTypeImages = new Set<string>();

const claimTypeImages = (names: readonly string[]): string[] => {
  const shown = scene;
  const claimed = shown ? [...new Map(names.map((name) => [name.toLowerCase(), name])).values()].filter((name) => !shown.hasTypeImage(name) && !askedTypeImages.has(name.toLowerCase())) : [];

  claimed.forEach((name) => askedTypeImages.add(name.toLowerCase()));
  return claimed;
};

const prepareTerrainTypes = (names: readonly string[]) => {
  const classes = state.terrain?.textures?.textureClasses;

  if (!classes || state.readOnly) {
    return;
  }

  const held = new Set(classes.map((entry) => entry.name.toLowerCase()));
  const widths = classWidths.claim(names.filter((name) => !held.has(name.toLowerCase())));
  const textures = claimTypeImages(names);

  if (widths.length || textures.length) {
    vscode.postMessage({ kind: 'prepareTerrainTypes', widths, textures });
  }
};

const prepareMapBrush = (mapBrush: MapBrush | undefined) => {
  if (mapBrush?.texture) {
    prepareTerrainTypes(mapBrush.texture.textures.map((texture) => texture.name));
  }
};

const HOVER_PREPARE_MS = 150;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
const textureThumbnails = createTextureThumbnails({
  request: (names) => vscode.postMessage({ kind: 'loadTextureThumbnails', names }),
  onReady: (name) => thumbnailSlots.fill('texture', name),
});
const thumbnailSlots = createThumbnailSlots({
  get: (kind, name) => (kind === 'model' ? modelThumbnails.get(name) : textureThumbnails.get(name)),
  request: (kind, name) => (kind === 'model' ? modelThumbnails.request(name) : textureThumbnails.request(name)),
  getColour: (name) => `rgb(${getFallbackColour(name).map((channel) => Math.round(channel * 255)).join(', ')})`,
});

const textureImportDialog = createTextureImportDialog({
  getClasses: () => state.terrain?.textures?.textureClasses ?? [],
  getTerrainTypes: () => terrainTypes,
  requestTargets: () => vscode.postMessage({ kind: 'listImportTargets' }),
  send(textures, target) {
    setAddedTexture(textures[0]?.name);
    vscode.postMessage({ kind: 'importTerrainTextures', textures, target });
  },
});

const importTextures = (files?: readonly File[]) => {
  const refusal = state.readOnly ? READ_ONLY_NOTICE : describeAddRefusal(state.terrain?.textures?.textureClasses ?? []);

  if (refusal) {
    showNotice(refusal);
    announce(refusal);
    return;
  }
  if (!isTerrainTypesAsked) {
    isTerrainTypesAsked = true;
    vscode.postMessage({ kind: 'listTerrainTypes' });
  }
  if (!files) {
    vscode.postMessage({ kind: 'pickTerrainImages' });
    return;
  }
  void Promise.all(files.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }))).then((read) => textureImportDialog.open(read));
};

const editTexture = (name: string) => vscode.postMessage({ kind: 'editTerrainTexture', name });

const newTexture = () => {
  const refusal = state.readOnly ? READ_ONLY_NOTICE : describeAddRefusal(state.terrain?.textures?.textureClasses ?? []);

  if (refusal) {
    showNotice(refusal);
    announce(refusal);
    return;
  }
  vscode.postMessage({ kind: 'newTerrainTexture' });
};

let mapBrushes: MapBrush[] = [];

const getPaintedBrush = (): MapBrush | undefined => {
  const name = terrainOptions.values.mapBrushName;

  return name === undefined ? undefined : listTextureBrushes(mapBrushes).find((mapBrush) => mapBrush.name === name);
};

const pickPaintedBrush = (name: string) => {
  terrainOptions.values.mapBrushName = name;
  prepareMapBrush(getPaintedBrush());
  terrainOptions.refresh();
  showHint();
  announce(l10n.t('Painting the textures of map brush {0}', name));
};

const texturePicker = createTexturePicker({
  getClasses: () => state.terrain?.textures?.textureClasses ?? [],
  getSelected: () => (terrainOptions.values.mapBrushName === undefined ? terrainOptions.values.textureClass : undefined),
  select(textureClass) {
    terrainOptions.values.textureClass = textureClass;
    terrainOptions.values.mapBrushName = undefined;
    prepareTerrainTypes([state.terrain?.textures?.textureClasses[textureClass]?.name ?? '']);
    terrainOptions.refresh();
    showHint();
    announce(l10n.t('Painting {0}', state.terrain?.textures?.textureClasses[textureClass]?.name ?? 'texture'));
  },
  createSwatch: (name, size) => thumbnailSlots.create('texture', name, size),
  getTerrainTypes: () => terrainTypes,
  requestTerrainTypes() {
    if (!isTerrainTypesAsked) {
      isTerrainTypesAsked = true;
      vscode.postMessage({ kind: 'listTerrainTypes' });
    }
  },
  add(name) {
    const refusal = state.readOnly ? READ_ONLY_NOTICE : describeAddRefusal(state.terrain?.textures?.textureClasses ?? []);

    if (refusal) {
      showNotice(refusal);
      announce(refusal);
      return;
    }
    setAddedTexture(name);
    vscode.postMessage({ kind: 'addTextureClass', name });
  },
  importTextures,
  editTexture,
  newTexture,
  getMapBrushes: () => mapBrushes,
  getSelectedBrush: () => terrainOptions.values.mapBrushName,
  selectBrush: pickPaintedBrush,
  hoverBrush(name) {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => prepareMapBrush(listTextureBrushes(mapBrushes).find((mapBrush) => mapBrush.name === name)), HOVER_PREPARE_MS);
  },
});

const autoPaintSettings: AutoPaintSettings = { rules: [], isOn: false };
const autoPaintPopover = createAutoPaintPopover({
  settings: autoPaintSettings,
  getClasses: () => state.terrain?.textures?.textureClasses ?? [],
  onChange: () => showHint(),
  applyToMap() {
    const said = texturePaint.paintMap(autoPaintSettings.rules);

    showNotice(said);
    announce(said);
  },
});

const terrainOptions = createTerrainToolOptions(
  () => {
    showTerrainOverlay();
    showHint();
    scene?.requestFrame();
  },
  () => toggleTerrainOverlay(),
  texturePicker,
  autoPaintPopover,
  {
    getClasses: () => state.terrain?.textures?.textureClasses ?? [],
    getCliffClass: () => {
      const textures = state.terrain?.textures;

      return textures && getMapCliffClass(createTileLayout(textures.textureClasses), textures.cliffRecords);
    },
    setCliffClass: (textureClass) => setCliffTexture(textureClass),
    getTerrainTypes: () => terrainTypes,
    requestTerrainTypes() {
      if (!isTerrainTypesAsked) {
        isTerrainTypesAsked = true;
        vscode.postMessage({ kind: 'listTerrainTypes' });
      }
    },
    addCliffType: (name) => addCliffTexture(name),
    createSwatch: (name, size) => thumbnailSlots.create('texture', name, size),
  },
  () => softenMapEdges(),
);

const addCliffTexture = (name: string) => {
  const refusal = state.readOnly ? READ_ONLY_NOTICE : describeAddRefusal(state.terrain?.textures?.textureClasses ?? []);

  if (refusal) {
    showNotice(refusal);
    announce(refusal);
    return;
  }
  prepareTerrainTypes([name]);
  void classWidths.whenAnswered([name]).then(() => {
    const plan = planClassAdds(state.terrain?.textures?.textureClasses ?? [], [name], classWidths);
    const added = plan.added[0];

    if (plan.refusal || !added) {
      const said = l10n.t('The map cannot take {0}: {1}', name, plan.refusal?.reason ?? name);

      showNotice(said);
      announce(said);
      return;
    }
    setCliffTexture(undefined, added);
  });
};

const setCliffTexture = (textureClass: number | undefined, added?: MapTextureClass) => {
  const heights = state.heights;
  const textures = state.terrain?.textures;
  const refusal = state.readOnly
    ? READ_ONLY_NOTICE
    : !heights || !textures
      ? l10n.t('This map has no texture layout to paint')
      : (state.terrain?.passability?.version ?? 0) < PAINTED_CLIFF_VERSION
        ? TOO_OLD_TO_EDIT
        : undefined;

  if (refusal) {
    showNotice(refusal);
    announce(refusal);
    return;
  }
  state.isCliffTextureCleared = textureClass === undefined && !added;

  const cells = { ...textures!, cliffRecords: textures!.cliffRecords as MapCliffRecord[] };
  const withClass = added && getAddedCliffTexturePatch(heights!.width, heights!.height, cells, added);
  const patch = withClass?.patch ?? getCliffTexturePatch(heights!.width, heights!.height, cells, textureClass);

  if (withClass) {
    receiveTextureClasses(withClass.classes);
  }
  if (patch) {
    const label = l10n.t('Set cliff texture');

    terrainEdits.apply(patch, label, withClass?.edits);
    minimap.invalidate();
    terrainOptions.refresh();
    announce(label);
  }
};

const receiveTextureClasses = (textureClasses: MapTextureClass[]) => {
  const textures = state.terrain?.textures;

  if (!textures) {
    return;
  }
  textures.textureClasses = textureClasses;
  scene?.setTextureClasses();

  const added = addedTextureName?.toLowerCase();
  const index = added === undefined ? -1 : textureClasses.findIndex((entry) => entry.name.toLowerCase() === added);

  if (index >= 0) {
    terrainOptions.values.textureClass = index;
    terrainOptions.values.mapBrushName = undefined;
    setAddedTexture(undefined);
  } else if ((terrainOptions.values.textureClass ?? 0) >= textureClasses.length) {
    terrainOptions.values.textureClass = undefined;
  }
  terrainOptions.refresh();
};

const texturePaint = createTexturePaint({
  get brush() {
    return terrainOptions.values.brush;
  },
  getHeights: () => state.heights,
  getTerrain: () => state.terrain,
  getEditRefusal: () => (state.readOnly ? READ_ONLY_NOTICE : undefined),
  getTextureClass: () => terrainOptions.values.textureClass,
  getEdge: () => terrainOptions.values.textureEdge,
  getEdgeNoise: () => ({ scale: terrainOptions.values.noiseScale, seed: terrainOptions.values.noiseSeed }),
  getEdgeRecess: () => ({ share: EDGE_RECESS_SHARE, scale: EDGE_RECESS_SCALE, seed: Math.floor(Math.random() * 0x7fffffff) }),
  getMerge: () => terrainOptions.values.textureMerge,
  getAutoPaintRules: () => (autoPaintSettings.isOn ? autoPaintSettings.rules : undefined),
  getMapBrush: getPaintedBrush,
  classWidths,
  setTextureClasses: (classes) => receiveTextureClasses(classes),
  getAddedClassWait: () =>
    addedTextureName !== undefined && addedTextureArrival
      ? { reason: l10n.t('Adding the texture {0} to the map: the stroke is painted once it has arrived', addedTextureName), done: addedTextureArrival }
      : undefined,
  isCliffTextureCleared: () => state.isCliffTextureCleared,
  onPicked(textureClass) {
    terrainOptions.values.textureClass = textureClass;
    terrainOptions.values.mapBrushName = undefined;
    terrainOptions.refresh();
    showHint();
  },
  send: (patch, label, edits) => {
    terrainEdits.send(patch, label, edits);
    minimap.invalidate();
    announce(label);
  },
  onChange: (rect) => onTerrainDrawn(rect),
});

const cliffFacePaint = createCliffFacePaint({
  get brush() {
    return terrainOptions.values.brush;
  },
  getHeights: () => state.heights,
  getTerrain: () => state.terrain,
  getEditRefusal: () => (state.readOnly ? READ_ONLY_NOTICE : undefined),
  isAdding: () => terrainOptions.values.texturePaintMode === 'cliffFace',
  isCliffTextureCleared: () => state.isCliffTextureCleared,
  send: (patch, label) => {
    terrainEdits.send(patch, label);
    minimap.invalidate();
    announce(label);
  },
  onChange: (rect) => onTerrainDrawn(rect),
});

const edgeSoftenPaint = createEdgeSoftenPaint({
  get brush() {
    return terrainOptions.values.brush;
  },
  getHeights: () => state.heights,
  getTerrain: () => state.terrain,
  getEditRefusal: () => (state.readOnly ? READ_ONLY_NOTICE : undefined),
  getMerge: () => terrainOptions.values.softenMerge,
  send: (patch, label) => {
    terrainEdits.send(patch, label);
    minimap.invalidate();
    announce(label);
  },
  onChange: (rect) => onTerrainDrawn(rect),
  notify: (message) => {
    showNotice(message);
    announce(message);
  },
});

const softenMapEdges = () => {
  const said = edgeSoftenPaint.softenMap();

  showNotice(said);
  announce(said);
};

const terrainTool = createTerrainTool({
  options: terrainOptions,
  texturePaint,
  cliffFacePaint,
  edgeSoftenPaint,
  getBandEdges: () => getPaintedBrush()?.bands?.edges,
  send: (patch, label) => {
    terrainEdits.send(patch, label);
    minimap.invalidate();
    announce(label);
  },
  onChange: (rect) => onTerrainDrawn(rect),
  onCursorChanged: () => {
    endStrokeWhenDone();
    if (scene) {
      scene.requestFrame();
    } else {
      draw();
    }
  },
  notify: (message) => {
    showNotice(message);
    announce(message);
  },
  withdraw: hideNotice,
  getRules: getBuildRules,
});

(window as unknown as { __terrainTool?: unknown }).__terrainTool = {
  get frameTimes() {
    return terrainTool.frameTimes;
  },
  options: terrainOptions.values,
  refresh: () => terrainOptions.refresh(),
  autoPaint: autoPaintSettings,
  get cursor() {
    return terrainTool.cursor;
  },
  toggleOverlay: () => toggleTerrainOverlay(),
};

let armedBrush: string | undefined;
let brushSaveTimer: ReturnType<typeof setTimeout> | undefined;
let scatterCount = '';
let pendingArm: string | undefined;
const BRUSH_SAVE_DELAY_MS = 500;

const scatterOptions = createScatterToolOptions(
  (mapBrush) => {
    if (mapBrush) {
      clearTimeout(brushSaveTimer);
      brushSaveTimer = setTimeout(() => vscode.postMessage({ kind: 'saveBrushes', brushes: mapBrushes }), BRUSH_SAVE_DELAY_MS);
    }
    if (scene) {
      scene.requestFrame();
    } else {
      draw();
    }
  },
  (name) => armBrush(name),
  (text) => {
    scatterCount = text;
    showHint();
  },
);

let firstPlacements: { map: unknown; indexes: Map<string, number> } = { map: undefined, indexes: new Map() };

const getModelReach = (template: string): number | undefined => {
  if (firstPlacements.map !== state.map) {
    const indexes = new Map<string, number>();

    state.map.objects.forEach((object, index) => {
      const key = object.template.toLowerCase();

      if (!indexes.has(key)) {
        indexes.set(key, index);
      }
    });
    firstPlacements = { map: state.map, indexes };
  }

  const index = firstPlacements.indexes.get(template.toLowerCase());
  const bounds = index === undefined ? undefined : scene?.getObjectShape(index)?.bounds;

  return bounds && Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0]), Math.abs(bounds.min[1]), Math.abs(bounds.max[1]));
};

const scatterEdits = new Set<number>();
let nextScatterEdit = 1;

const scatterTool = createScatterTool({
  options: scatterOptions,
  terrain: {
    onChange: (rect) => onTerrainDrawn(rect),
    sendWithPatch(patch, edits, label) {
      terrainEdits.send(patch, label, edits);
      minimap.invalidate();
      announce(label);
    },
    classWidths,
    setTextureClasses: (classes) => receiveTextureClasses(classes),
  },
  send: (edits, label) => {
    const id = nextScatterEdit++;

    scatterEdits.add(id);
    vscode.postMessage({ kind: 'edit', id, edit: edits.length === 1 ? { ...edits[0], label } : { kind: 'batch', label, edits } });
    announce(label);
  },
  isApplying: () => scatterEdits.size > 0 || terrainEdits.pending > 0,
  onGhostChanged: () => {
    if (scene) {
      scene.requestFrame();
    } else {
      draw();
    }
  },
  onCursorChanged: () => {
    endStrokeWhenDone();
    if (scene) {
      scene.requestFrame();
    } else {
      draw();
    }
  },
  notify: (message) => {
    showNotice(message);
    announce(message);
  },
  withdraw: hideNotice,
  getModelReach,
});

(window as unknown as { __scatterTool?: unknown }).__scatterTool = {
  options: scatterOptions,
  get ghost() {
    return scatterTool.ghost;
  },
  get frameTimes() {
    return scatterTool.frameTimes;
  },
};

const armBrush = (name: string | undefined) => {
  if (name && !mapBrushes.some((mapBrush) => mapBrush.name === name)) {
    pendingArm = name;
    return;
  }
  pendingArm = undefined;
  armedBrush = name;
  scatterOptions.setBrushes(mapBrushes, armedBrush);
  brushesSection.setBrushes(mapBrushes, armedBrush);

  const mapBrush = scatterOptions.values.mapBrush;

  prepareMapBrush(mapBrush);
  if (mapBrush) {
    vscode.postMessage({ kind: 'loadCheckFacts', templates: mapBrush.rows.map((row) => row.template) });
    if (router.tool !== 'scatter' && !state.readOnly) {
      applyTool('scatter');
      announce(l10n.t('Map brush tool, {0}', mapBrush.name));
    }
  }
};

const hoverPreview = createHoverPreview();

let createPreview: HTMLCanvasElement | undefined;

let isViewLocked = false;

const getViewLockReason = () => l10n.t('Generate the map first, or turn Generate terrain off, to switch between 2D and 3D');

const lockViewSwitch = (isLocked: boolean) => {
  if (isLocked === isViewLocked) {
    return;
  }
  isViewLocked = isLocked;
  for (const button of [view2dButton, view3dButton]) {
    button.dataset.title ??= button.title;
    button.title = isLocked ? getViewLockReason() : button.dataset.title;
    button.setAttribute('aria-disabled', String(isLocked));
  }
  if (isLocked && (scene || open3d.isHeld)) {
    show3d(false);
    applyTool('create');
  }
};

const createPanel = createCreatePanel({
  post: (message) => vscode.postMessage(message),
  createTexturePicker: (onPick) =>
    createTexturePicker({
      getClasses: () => (state.terrain?.textures?.textureClasses ?? []).slice(0, 1),
      getSelected: () => (state.terrain?.textures?.textureClasses.length ? 0 : undefined),
      select(textureClass) {
        const name = state.terrain?.textures?.textureClasses[textureClass]?.name;

        if (name !== undefined) {
          onPick(name);
        }
      },
      createSwatch: (name, size) => thumbnailSlots.create('texture', name, size),
      getTerrainTypes: () => terrainTypes,
      requestTerrainTypes() {
        if (!isTerrainTypesAsked) {
          isTerrainTypesAsked = true;
          vscode.postMessage({ kind: 'listTerrainTypes' });
        }
      },
      add: onPick,
      emptyLabel: l10n.t('First grass'),
      preview: hoverPreview,
    }),
  showPreview(shown) {
    const stage = document.getElementById('stage')!;

    if (shown && shown.parentElement !== stage) {
      stage.append(shown);
    }
    createPreview?.toggleAttribute('hidden', createPreview !== shown);
    shown?.removeAttribute('hidden');
    createPreview = shown ?? createPreview;
  },
  showSketchBoard(board) {
    const stage = document.getElementById('stage')!;

    if (board && board.parentElement !== stage) {
      stage.append(board);
    }
    board?.removeAttribute('hidden');
    stage.querySelector('.sketch-board:not([hidden])')?.toggleAttribute('hidden', !board);
  },
  getMapSize: () => state.heights && { width: state.heights.width, height: state.heights.height, border: state.heights.border },
  lockViewSwitch,
  announce,
  workerSource: document.getElementById('createWorker')?.dataset.src,
  showCatalogue() {
    const section = catalogueSection.element;

    layout.showTab('objects');
    if (!section.offsetParent) {
      layout.toggle('objects');
    }
    section.open = true;
    section.scrollIntoView({ block: 'start' });
    section.querySelector('summary')?.focus();
  },
});

document.getElementById('infoPanel')!.prepend(createPanel.element);
const modelThumbnails = createModelThumbnails({
  request: (templates) => vscode.postMessage({ kind: 'loadObjectModels', templates, forThumbnail: true }),
  onReady(template) {
    thumbnailSlots.fill('model', template);
    brushesSection.templatePicker?.showThumbnail(template);
    palettePanel.templatePicker?.showThumbnail(template);
    palettePanel.showThumbnail(template);
    catalogueSection.showThumbnail(template);
  },
});
let templateSortings: Map<string, string> | undefined;
let isSortingsAsked = false;

const requestSortings = () => {
  if (!isSortingsAsked) {
    isSortingsAsked = true;
    vscode.postMessage({ kind: 'loadTemplateSortings' });
  }
};

const listSelectedTemplates = () =>
  listSelected(state.selection, 'object')
    .map((index) => state.map.objects[index])
    .filter((object) => object && !isWaypoint(object))
    .map((object) => object.template);

const captureArea = () => {
  const area = getSelectionArea();
  const getSorting = (template: string) => templateSortings?.get(template.toLowerCase());

  requestSortings();
  if (area) {
    brushesSection.openNew(captureFromPage(area.name, area.polygon, getSorting));
    announce(l10n.t('Captured {0}: check the new map brush and save it', area.name));
    return;
  }
  if (state.readOnly) {
    showNotice(l10n.t('Select a trigger area or objects to capture on a read-only map'));
    return;
  }
  applyTool('scatter');
  scatterTool.startCapture((corners) => {
    brushesSection.openNew(captureFromPage(l10n.t('Captured'), corners, getSorting));
    showHint();
    announce(l10n.t('Captured the area: check the new map brush and save it'));
  });
  showHint();
};

const armEntry = (entry: PaletteEntry) => {
  if (entry.kind === 'brush') {
    const isTexturePainting = router.tool === 'terrain' && terrainOptions.values.subTool === 'texture' && terrainOptions.values.texturePaintMode === 'texture';

    if (isTexturePainting && listTextureBrushes(mapBrushes).some((mapBrush) => mapBrush.name === entry.name)) {
      pickPaintedBrush(entry.name);
    } else {
      armBrush(entry.name);
    }
    return;
  }
  if (state.readOnly) {
    showNotice(READ_ONLY_NOTICE);
    return;
  }
  if (entry.kind === 'template') {
    templateInput.value = entry.name;
    startPlace();
    return;
  }

  const classes = state.terrain?.textures?.textureClasses ?? [];
  const index = classes.findIndex((each) => each.name.toLowerCase() === entry.name.toLowerCase());

  terrainOptions.values.subTool = 'texture';
  terrainOptions.values.mapBrushName = undefined;
  if (index >= 0) {
    terrainOptions.values.textureClass = index;
    prepareTerrainTypes([entry.name]);
  } else {
    const refusal = describeAddRefusal(classes);

    if (refusal) {
      showNotice(refusal);
      return;
    }
    setAddedTexture(entry.name);
    vscode.postMessage({ kind: 'addTextureClass', name: entry.name });
  }
  applyTool('terrain');
  terrainOptions.refresh();
  announce(l10n.t('Painting {0}', entry.name));
};

const palettePanel = createPalettePanel({
  save: (palettes: MapPalette[]) => vscode.postMessage({ kind: 'savePalettes', palettes }),
  importPalettes: () => vscode.postMessage({ kind: 'importPalettes' }),
  exportPalettes: (names) => vscode.postMessage({ kind: 'exportPalettes', names }),
  arm: armEntry,
  listSelectedTemplates,
  getThumbnail: (template) => modelThumbnails.get(template),
  requestThumbnail: (template) => modelThumbnails.request(template),
  createThumbnail: (kind, name, size) => thumbnailSlots.create(kind, name, size),
  createTemplatePicker: (onPick) => createObjectPicker(onPick),
  createTexturePicker: (onPick) => createTypePicker(onPick, l10n.t('Add texture'), { importTextures, editTexture, newTexture }),
  preview: hoverPreview,
});

const brushesSection = createBrushesSection({
  listSelectedTemplates,
  save: (next) => vscode.postMessage({ kind: 'saveBrushes', brushes: next }),
  importBrushes: () => vscode.postMessage({ kind: 'importBrushes' }),
  exportBrushes: (names) => vscode.postMessage({ kind: 'exportBrushes', names }),
  arm: (name) => armBrush(name),
  capture: captureArea,
  getSorting: (template) => templateSortings?.get(template.toLowerCase()),
  createTemplatePicker: (onPick) => createObjectPicker(onPick),
  createThumbnail: (kind, name, size) => thumbnailSlots.create(kind, name, size),
  createTexturePicker: (onPick) => createTypePicker(onPick, l10n.t('Add texture')),
});

function createObjectPicker(onPick: (template: string) => void) {
  return createTemplatePicker(
    {
      getTemplates: () => templateNames,
      getSorting: (template) => templateSortings?.get(template.toLowerCase()),
      hasSortings: () => !!templateSortings,
      requestSortings,
      getThumbnail: (template) => modelThumbnails.get(template),
      requestThumbnail: (template) => modelThumbnails.request(template),
      createThumbnail: (template) => thumbnailSlots.create('model', template),
      onPick,
      preview: hoverPreview,
    },
    l10n.t('Add object'),
  );
}

function createTypePicker(onPick: (name: string) => void, emptyLabel: string, editing: Pick<TexturePickerHost, 'importTextures' | 'editTexture' | 'newTexture'> = {}) {
  return createTexturePicker({
    getClasses: () => state.terrain?.textures?.textureClasses ?? [],
    getSelected: () => undefined,
    select(textureClass) {
      const name = state.terrain?.textures?.textureClasses[textureClass]?.name;

      if (name !== undefined) {
        onPick(name);
      }
    },
    createSwatch: (name, size) => thumbnailSlots.create('texture', name, size),
    getTerrainTypes: () => terrainTypes,
    requestTerrainTypes() {
      if (!isTerrainTypesAsked) {
        isTerrainTypesAsked = true;
        vscode.postMessage({ kind: 'listTerrainTypes' });
      }
    },
    add: onPick,
    emptyLabel,
    preview: hoverPreview,
    ...editing,
  });
}

const catalogueSection = createCatalogueSection({
  request: () => vscode.postMessage({ kind: 'loadCatalogue' }),
  save: (user) => vscode.postMessage({ kind: 'saveUserCatalogue', catalogue: user }),
  importList: () => vscode.postMessage({ kind: 'importUserCatalogue' }),
  exportList: () => vscode.postMessage({ kind: 'exportUserCatalogue' }),
  createTemplatePicker: (onPick) =>
    createTemplatePicker(
      {
        getTemplates: () => templateNames,
        getSorting: (template) => templateSortings?.get(template.toLowerCase()),
        hasSortings: () => !!templateSortings,
        requestSortings,
        getThumbnail: (template) => modelThumbnails.get(template),
        requestThumbnail: (template) => modelThumbnails.request(template),
        onPick,
        preview: hoverPreview,
      },
      l10n.t('Add object'),
    ),
  createTexturePicker: (onPick) => createTypePicker(onPick, l10n.t('Add texture')),
  getThumbnail: (template) => modelThumbnails.get(template),
  requestThumbnail: (template) => modelThumbnails.request(template),
  getTextureSwatch(name, colour) {
    const thumbnail = textureThumbnails.get(name);

    textureThumbnails.request(name);

    return thumbnail ? `url(${thumbnail}) center / cover` : colour ? `rgb(${colour.join(', ')})` : `rgb(${getFallbackColour(name).map((channel) => Math.round(channel * 255)).join(', ')})`;
  },
  preview: hoverPreview,
});

document.getElementById('objectsTab')!.append(palettePanel.element, brushesSection.element, catalogueSection.element);

let lastView: TerrainView3d | undefined;
let modeHint = '';
let dragHint = '';
let aidHint = '';

const KEEP_INTERVAL_MS = 1000;

const router = createToolRouter('select');

copyButton.type = 'button';
copyButton.id = 'copyToWorkspace';
copyButton.className = 'link-button';
copyButton.textContent = l10n.t('Copy to workspace…');
copyButton.title = l10n.t('Copy this map into a workspace folder and open the copy to edit it');
copyButton.onclick = () => vscode.postMessage({ kind: 'copyToWorkspace' });

const showEmptyMap = () => {
  if (document.getElementById('emptyMap')) {
    return;
  }

  const panel = document.createElement('div');
  const text = document.createElement('p');
  const button = document.createElement('button');

  panel.id = 'emptyMap';
  text.textContent = l10n.t('This map file is empty.');
  button.type = 'button';
  button.textContent = l10n.t('New Map…');
  button.title = l10n.t('Make a new map: its size, ground, players and weather');
  button.onclick = () => vscode.postMessage({ kind: 'newMap' });
  panel.append(text, button);
  document.body.append(panel);
  button.focus();
};

const getOwners = () => ({ sides: state.map.sides, teams: state.map.teams });

const living = createLivingMap({
  post: (message) => vscode.postMessage(message),
  getMap: () => state.map,
  getHeights: () => state.heights,
  getTerrain: () => state.terrain,
  groundHeight: (x, y) => scene?.getGroundPoint(x, y)[2] ?? 0,
  getFocus() {
    const view = scene?.getView();

    return view && { x: view.focus[0], y: view.focus[1], distance: view.distance };
  },
  showObjects: () => showSceneObjects(),
  previewObjects: (indexes) => scene?.previewObjects(indexes),
  forgetInstance: (id) => playgroundPass?.stopInstance(id, true),
  fireEffect: (name, at) => playgroundPass?.fireEffect(name, true, at),
  listMovers: () =>
    playground.instances
      .filter((instance) => !instance.isDummy && getUnitCombat(instance)?.locomotion)
      .map((instance) => ({
        x: instance.position[0],
        y: instance.position[1],
        radius: getUnitCombat(instance)?.radius ?? 0,
        isMoving: !!instance.action?.isMoving,
      })),
  onStatus: () => showHint(),
});

(window as unknown as { __living?: unknown }).__living = living.stats;

const showSceneObjects = () => {
  living.sync(state.map.objects);

  const views = living.getViews();
  const elsewhere = [...(views ? living.getHidden() : []), ...scriptsTool.listTestPlaced()];
  const hidden = elsewhere.length ? new Set([...state.hideLockIndex.hiddenObjects, ...elsewhere]) : state.hideLockIndex.hiddenObjects;

  hiddenForTest = scriptsTool.listTestPlaced().join();
  scene?.setObjects(views ?? state.map.objects, getLastSelected(state.selection, 'object'), getOwners(), hidden);
};

let hiddenForTest = '';

const showStatus = (text: string, statistics?: string) => {
  terrainStatus.textContent = text;
  terrainStatus.hidden = !text;
  if (statistics !== undefined) {
    renderStatistics.textContent = statistics || l10n.t('Nothing to report');
  }
};

const getToolContext = (): ToolContext => ({ view: scene ? '3d' : '2d', readOnly: state.readOnly });

const describeToolSelection = (): string =>
  router.tool === 'play'
    ? playground.selection.size === 0
      ? l10n.t('No playground objects selected')
      : playground.selection.size === 1
        ? l10n.t('1 playground object selected')
        : l10n.t('{0} playground objects selected', playground.selection.size)
    : describeSelection(state.selection);

const labelViews = () => {
  const tool = l10n.t('{0} tool', getTool(router.tool).label);

  canvas.setAttribute('aria-label', l10n.t('2D map view. {0}. {1}.', tool, describeSelection(state.selection)));
  scene?.canvas.setAttribute('aria-label', l10n.t('3D map view. {0}. {1}. Press ? for the controls.', tool, describeToolSelection()));
};

const getToolHint = (): string => {
  switch (router.tool) {
    case 'play':
      return [hints.PLAY_HINT, living.describe()].filter(Boolean).join(' · ');
    case 'scatter':
      return scatterTool.isCapturing() ? hints.CAPTURE_HINT : scatterCount || hints.SCATTER_HINT;
    case 'terrain': {
      const { subTool, texturePaintMode, mapBrushName } = terrainOptions.values;

      if (subTool === 'ramp') {
        return hints.RAMP_HINT;
      }
      if (subTool === 'softenEdges') {
        return hints.SOFTEN_EDGES_HINT;
      }
      if (subTool !== 'texture') {
        return hints.TERRAIN_HINT;
      }
      return texturePaintMode === 'cliffFace'
        ? hints.CLIFF_FACE_HINT
        : texturePaintMode === 'noCliffFace'
          ? hints.NO_CLIFF_FACE_HINT
          : mapBrushName === undefined
            ? hints.TEXTURE_HINT
            : hints.BRUSH_TEXTURE_HINT;
    }
    case 'water':
      return getWaterHint(waterTool.picture, waterOptions.values.isPicking);
    case 'roads':
      return getRoadHint(roadTool.picture);
    case 'waypoints':
      return hints.WAYPOINT_HINT;
    case 'scripts':
      return hints.SCRIPTS_HINT;
    case 'areas':
      return !areaTool.isDrawing() && areaTool.picture.handled !== undefined ? hints.AREA_EDIT_HINT : hints.AREA_DRAW_HINT;
    default:
      return waterSelect.picture ? WATER_SELECT_HINT : state.selection.size ? hints.SELECTED_HINT : hints.SELECT_HINT;
  }
};

const showHint = () => {
  const isReadOnlyShown = state.readOnly && router.tool !== 'play' && router.tool !== 'scripts' && !modeHint && !dragHint && !aidHint;

  hint.textContent = modeHint || aidHint || dragHint || (isReadOnlyShown ? hints.READ_ONLY_HINT : getToolHint());
  copyButton.hidden = !isReadOnlyShown;
  if (isReadOnlyShown) {
    hint.after(copyButton);
  }
};

watchMode((text) => {
  modeHint = text;
  showModebar();
  showHint();
});

const selectOptions = createSelectOptions();

const waypointOptions = createWaypointOptions();
const areaOptions = createAreaOptions();

const waypointTool = createWaypointTool({
  options: waypointOptions,
  setSelection: (selection) => actions.setSelection(selection),
});

const showModebar = () => {
  document.getElementById('modebar')!.hidden = !state.mode && !areaTool.isDrawing() && !waterTool.isDrawing() && !roadTool.isDrawing();
};

const areaTool = createAreaTool({
  options: areaOptions,
  setSelection: (selection) => actions.setSelection(selection),
  onDrawingChanged: () => {
    showModebar();
    showHint();
  },
});

const waterOptions = createWaterToolOptions(() => showHint());
const waterTool = createWaterTool({
  options: waterOptions,
  setSelection: (selection) => actions.setSelection(selection),
  onDrawingChanged: () => {
    showModebar();
    showHint();
  },
  groundHeight: (x, y) => state.heights && getGroundHeight({ ...state.heights, verticalScale: state.terrain?.verticalScale ?? 1 }, x, y),
  previewWater: () => {
    scene?.setWater(true);
    draw();
  },
});

const waterSelect = createWaterSelect({
  setSelection: (selection) => actions.setSelection(selection),
  options: selectOptions,
  groundHeight: (x, y) => state.heights && getGroundHeight({ ...state.heights, verticalScale: state.terrain?.verticalScale ?? 1 }, x, y),
  previewWater: () => {
    scene?.setWater(true);
    draw();
  },
  isActive: () => router.tool === 'select',
  isShown: () => !state.hideLock.hiddenKinds.has('water'),
  showHint: (text) => {
    dragHint = text ?? '';
    showHint();
  },
});

(window as unknown as { __mapWater?: unknown }).__mapWater = {
  get outlines() {
    return listWaterOutlines(state.terrain).map(({ thing, points }) => ({ id: toWaterId(thing), points }));
  },
  toClient: (x: number, y: number) => (scene ? overlays.viewport : viewport2d)?.toClient(x, y),
  get selection() {
    return [...state.selection];
  },
};

(window as unknown as { __mapObjects?: unknown }).__mapObjects = {
  get list() {
    return state.map.objects.map(({ index, template, x, y, z, angle }) => ({ index, template, x, y, z, angle }));
  },
};

const roadOptions = createRoadToolOptions(() => showHint());
const roadTool = createRoadTool({
  options: roadOptions,
  setSelection: (selection) => actions.setSelection(selection),
  onDrawingChanged: () => {
    showModebar();
    showHint();
  },
  getLimits: getRoadLimits,
  previewRoads: () => {
    scene?.previewRoads([...state.map.objects]);
    draw();
  },
});

setRoadInspectorSources({ getRoadTypes: () => roadOptions.roadTypes, getLimits: getRoadLimits });

const paintRoadPicture = (context: CanvasRenderingContext2D, project: GroundProjection, trace: TraceLine) => {
  const selected = new Set(listSelected(state.selection, 'road'));

  if (state.hideLock.hiddenKinds.has('roads') || (router.tool !== 'roads' && !selected.size)) {
    return;
  }
  paintRoadTool(
    context,
    router.tool === 'roads' ? roadTool.picture : { segments: listRoadSegments(state.map.objects).filter((segment) => selected.has(segment.index)), isSnapped: false },
    project,
    trace,
    selected,
  );
};

let isRoadTypesAsked = false;
const askRoadTypes = () => {
  if (!isRoadTypesAsked) {
    isRoadTypesAsked = true;
    vscode.postMessage({ kind: 'listRoadTypes' });
  }
};

askRoadTypes();

const selectTool3d = createSelectTool3d({
  setSelection: (selection) => actions.setSelection(selection),
  options: selectOptions,
  showHint: (text) => {
    dragHint = text ?? '';
    showHint();
  },
  isActive: () => router.tool === 'select',
  pickArea: (clientX, clientY) => {
    const area = overlays.viewport ? pickArea(overlays.viewport, readPickSource(), clientX, clientY) : undefined;

    return area !== undefined && isAreaPickable(state.hideLockIndex, area) ? area : undefined;
  },
  onHoverChanged: () => overlays.redraw(),
});

const overlays = createMapOverlays3d({
  getTool: () => router.tool,
  getAreaPicture: () => areaTool.picture,
  getWaypointPicture: () => waypointTool.picture,
  getSelectHover: () => selectTool3d.getHover(),
  getAreaNameMode: () => state.areaNames,
  paintTool: (context, projectGround, trace) => {
    if (!state.hideLock.hiddenKinds.has('water')) {
      const isRiverTool = router.tool === 'water' && waterOptions.values.subTool === 'river';

      paintRiverOutlines(context, state.terrain, listOutlinedRivers(state.selection, state.terrain, isRiverTool), trace);
      if (router.tool !== 'water') {
        paintWaterBorders(
          context,
          state.terrain,
          { isAll: state.layers.waterBorders, hovered: waterSelect.hovered, selected: listSelectedWater(state.selection, state.terrain) },
          trace,
        );
      }
      if (waterSelect.picture) {
        paintWaterTool(context, waterSelect.picture, state.terrain, projectGround, trace);
      }
    }
    if (router.tool === 'water') {
      paintWaterTool(context, waterTool.picture, state.terrain, projectGround, trace);
    }
    paintRoadPicture(context, projectGround, trace);
    debugView.paint(context, projectGround, trace);
    paintScripts(context, projectGround, trace);
  },
  getGroundLayer: () => {
    const pixels = terrainOverlay.pixels;

    return debugView.getGroundLayer(pixels && { pixels, version: terrainOverlay.version });
  },
});

const editAids = createEditAids({
  stage,
  getScene: () => scene,
  isView: (target) => target === canvas || (!!scene && target === scene.canvas),
  toWorld: (clientX, clientY) => (scene ? overlays.viewport : viewport2d)?.toWorld(clientX, clientY),
  isSelectTool: () => router.tool === 'select',
  getGrid: () => selectOptions.values.grid,
  isSnapping: (isCtrl) => selectOptions.isSnapping(isCtrl),
  getExtent: () => viewport2d.extent,
  getViewCentre: () => {
    const [minX, minY, maxX, maxY] = viewport2d.extent;
    const focus = scene?.getView().focus;

    return focus ? [focus[0], focus[1]] : [(minX + maxX) / 2, (minY + maxY) / 2];
  },
  redraw: () => {
    draw();
    scene?.requestDraw();
  },
  showHint: (text) => {
    aidHint = text ?? '';
    showHint();
  },
  onChange: () => editControls.update(),
});

const minimap = createMinimap();

const getSceneLayers = (): TerrainSceneLayers => ({
  ...state.layers,
  water: !state.hideLock.hiddenKinds.has('water'),
  roads: !state.hideLock.hiddenKinds.has('roads'),
});

const applyHideLock = () => {
  state.hideLockIndex = indexHideLock(state.hideLock, state.map);

  const { hiddenObjects, hiddenAreas } = state.hideLockIndex;
  const kept = [...state.selection].filter((id) => {
    const thing = parseThingId(id);

    return !thing || (thing.kind === 'object' ? !hiddenObjects.has(thing.index) : thing.kind === 'area' ? !hiddenAreas.has(thing.index) : true);
  });

  scene?.setLayers(getSceneLayers());
  actions.setSelection(new Set(kept));
};

const selectFound = (indexes: number[], none: string) => {
  if (!indexes.length) {
    showNotice(none);
    return;
  }
  actions.setSelection(new Set(indexes.map(toObjectId)));
};

const replaceForm = createReplaceForm({ listTemplates: () => templateNames });

const editControls = createEditControls({
  aids: editAids,
  getSelection: () => state.selection,
  selectSimilar: () =>
    selectFound(
      listSimilar(state.map.objects, listSelected(state.selection, 'object'), (index) => isObjectPickable(state.hideLockIndex, index)),
      l10n.t('No other object shares a template with the selection'),
    ),
  selectInArea: () =>
    selectFound(
      listInAreas(state.map.objects, state.map.triggerAreas, listSelected(state.selection, 'area'), (index) => isObjectPickable(state.hideLockIndex, index)),
      l10n.t('No object stands inside the selected area'),
    ),
  replaceTemplate: () => replaceForm.open((document.getElementById('filter') as HTMLInputElement).value),
  hideSelected: () => {
    announce(l10n.t('Hid {0}', formatThings(addSelectedThings(state.hideLock.hiddenThings, state.map, state.selection))));
    applyHideLock();
  },
  lockSelected: () => {
    announce(l10n.t('Locked {0}', formatThings(addSelectedThings(state.hideLock.lockedThings, state.map, state.selection))));
    applyHideLock();
  },
});

const paintScripts = (context: CanvasRenderingContext2D, projectGround: GroundProjection, trace: TraceLine) => {
  const picture = scriptsTool.getPicture();

  if (picture) {
    paintScriptPicture(context, picture, projectGround, trace);
  }
  scriptsTool.paintTest(context, projectGround);
};

setToolPainter({
  paint(context) {
    if (!state.hideLock.hiddenKinds.has('water')) {
      paintWater2d(context, state.terrain, project, listSelectedWater(state.selection, state.terrain), router.tool === 'water' ? waterTool.picture.hovered : waterSelect.hovered);
      if (waterSelect.picture) {
        paintWaterTool(context, waterSelect.picture, state.terrain, project, (points, isClosed) =>
          [...points, ...(isClosed && points.length > 2 ? [points[0]] : [])].map(([x, y]) => project(x, y)),
        );
      }
    }
    if (router.tool === 'water') {
      paintWaterTool(context, waterTool.picture, state.terrain, project, (points, isClosed) =>
        [...points, ...(isClosed && points.length > 2 ? [points[0]] : [])].map(([x, y]) => project(x, y)),
      );
    }
    if (!state.hideLock.hiddenKinds.has('roads') && state.layers.objects && state.heights) {
      paintRoads2d(
        context,
        listRoadSegments(state.map.objects).filter((segment) => !state.hideLockIndex.hiddenObjects.has(segment.start)),
        project,
        canvas.width / (state.heights.width * 10),
        new Set(listSelected(state.selection, 'road')),
        router.tool === 'roads' ? roadTool.picture.hovered : undefined,
      );
    }
    paintRoadPicture(context, project, (points) => points.map(([x, y]) => project(x, y)));
    if (router.tool === 'areas') {
      paintAreaTool(
        context,
        areaTool.picture,
        (index) => state.map.triggerAreas[index]?.points,
        project,
        (points, isClosed) => [...points, ...(isClosed && points.length > 2 ? [points[0]] : [])].map(([x, y]) => project(x, y)),
      );
    }

    const cursor = router.tool === 'terrain' ? terrainTool.cursor : router.tool === 'scatter' ? scatterTool.cursor : undefined;
    const ghost = router.tool === 'scatter' ? scatterTool.ghost : undefined;

    if (ghost && state.heights) {
      paintGhost2d(context, ghost, project, canvas.width / (state.heights.width * 10));
    }
    if (cursor) {
      paintCursor2d(context, cursor, project);
    }

    const link = waypointTool.picture.link;
    const from = link && state.map.objects[link.from];

    if (router.tool === 'waypoints' && link && from) {
      const toggle = link.target === undefined ? undefined : buildLinkToggle(state.map.objects, state.map.waypointLinks, link.from, link.target);

      paintLinkDrag(context, project(from.x, from.y), project(link.to[0], link.to[1]), toggle?.label);
    }
    debugView.paint(context, project, (points) => points.map(([x, y]) => project(x, y)));
    paintScripts(context, project, (points, isClosed) => [...points, ...(isClosed && points.length > 2 ? [points[0]] : [])].map(([x, y]) => project(x, y)));
    if (state.heights) {
      editAids.paint({
        context,
        project,
        extent: viewport2d.extent,
        pixelsPerUnit: canvas.width / (state.heights.width * 10),
        isDraped: false,
      });
    }
  },
  hoveredArea: () => (router.tool === 'areas' ? areaTool.picture.hoveredArea : undefined),
  isAreaToolActive: () => router.tool === 'areas',
  paintGround: (context, scale) => {
    terrainOverlay.paint2d(context, scale);
    debugView.paintCells2d(context, scale);
  },
});
const isStroking = () => terrainTool.isBusy() || scatterTool.isBusy();

const endStrokeWhenDone = () => {
  if (!isStroking()) {
    terrainEdits.endStroke();
    scene?.setStroking(false);
  }
};

const markStrokes = (handler: ToolHandler): ToolHandler => ({
  ...handler,
  pointerdown(event) {
    terrainEdits.beginStroke();
    handler.pointerdown?.(event);
    scene?.setStroking(isStroking());
    endStrokeWhenDone();
  },
});

router.setHandler('waypoints', '2d', waypointTool.handlerFor(viewport2d));
router.setHandler('areas', '2d', areaTool.handlerFor(viewport2d));
router.setHandler('water', '2d', waterTool.handlerFor(viewport2d));
router.setHandler('roads', '2d', roadTool.handlerFor(viewport2d));
router.setHandler('terrain', '2d', markStrokes(terrainTool.handlerFor(viewport2d)));
router.setHandler('scatter', '2d', markStrokes(scatterTool.handlerFor(viewport2d)));

const showToolOptions = () => {
  closeOptionMenu();
  if (router.tool === 'scripts') {
    toolOptions.replaceChildren(scriptsTool.options);
  } else if (router.tool === 'play') {
    toolOptions.replaceChildren(playgroundPanel.playerControl);
  } else if (router.tool === 'select' && !state.readOnly) {
    selectOptions.setView(scene ? '3d' : '2d');
    editControls.update();
    toolOptions.replaceChildren(selectOptions.element, editControls.element);
  } else if (router.tool === 'waypoints' && !state.readOnly) {
    toolOptions.replaceChildren(waypointOptions.element);
  } else if (router.tool === 'terrain' && !state.readOnly) {
    toolOptions.replaceChildren(terrainOptions.element);
  } else if (router.tool === 'scatter' && !state.readOnly) {
    toolOptions.replaceChildren(scatterOptions.element);
  } else if (router.tool === 'areas' && !state.readOnly) {
    toolOptions.replaceChildren(areaOptions.element);
  } else if (router.tool === 'water' && !state.readOnly) {
    toolOptions.replaceChildren(waterOptions.element);
  } else if (router.tool === 'roads' && !state.readOnly) {
    toolOptions.replaceChildren(roadOptions.element);
  } else {
    toolOptions.replaceChildren();
  }
  toolOptions.hidden = !toolOptions.childElementCount;
};

const listSelectedScriptThings = (): { kind: 'team' | 'unit' | 'area' | 'waypoint' | 'path'; name: string }[] => [
  ...listSelected(state.selection, 'area').flatMap((index) => {
    const area = state.map.triggerAreas[index];

    return area ? [{ kind: 'area' as const, name: area.name }] : [];
  }),
  ...listSelected(state.selection, 'object').flatMap((index) => {
    const object = state.map.objects[index];
    const name = object ? getObjectName(object) : '';
    const team = object ? getOwner(object).split('/').pop()! : '';

    return [...(name ? [{ kind: isWaypoint(object) ? ('waypoint' as const) : ('unit' as const), name }] : []), ...(team ? [{ kind: 'team' as const, name: team }] : [])];
  }),
];

const scriptsTool = createScriptsTool(document.getElementById('scriptDock')!, {
  testDock: document.getElementById('testDock')!,
  getMap: () => state.map,
  isReadOnly: () => state.readOnly,
  getSelectedThings: listSelectedScriptThings,
  sendEdit,
  setScripts(scripts) {
    state.map = { ...state.map, scripts };
  },
  activate: () => applyTool('scripts'),
  post: (message) => vscode.postMessage(message),
  notify: showNotice,
  goTo(x, y) {
    scene?.flyToPoint(scene.getGroundPoint(x, y));
  },
  redraw() {
    draw();
    overlays.redraw();
    if (scriptsTool.listTestPlaced().join() !== hiddenForTest) {
      showSceneObjects();
    }
    scene?.requestDraw();
  },
  showPanel: (panel) => {
    if (panel === 'info') {
      showInfoTab(false);
    } else {
      layout.showTab('script');
    }
    layout.showPanel(panel);
  },
  postSound: (request) => vscode.postMessage(request),
  announce,
});
document.getElementById('scriptsTab')!.append(scriptsTool.list);
document.getElementById('scriptTab')!.append(scriptsTool.view);
setScriptOpener((path) => {
  applyTool('scripts');
  scriptsTool.open(path);
});

const SCRIPT_CLICK_SLOP = 4;
const SCRIPT_PICK_PIXELS = 10;

const createScriptPicker = (viewport: ToolViewport): ToolHandler => {
  let pressed: [number, number] | undefined;

  return {
    pointerdown(event) {
      pressed = event.button === 0 ? [event.clientX, event.clientY] : undefined;
    },
    pointerup(event) {
      const from = pressed;

      pressed = undefined;
      if (!from || Math.hypot(event.clientX - from[0], event.clientY - from[1]) > SCRIPT_CLICK_SLOP) {
        return;
      }

      const at = viewport.toWorld(event.clientX, event.clientY);
      const beside = viewport.toWorld(event.clientX + SCRIPT_PICK_PIXELS, event.clientY);

      if (at) {
        scriptsTool.pick(at[0], at[1], beside ? Math.hypot(beside[0] - at[0], beside[1] - at[1]) : SCRIPT_PICK_PIXELS);
      }
    },
  };
};
router.setHandler('scripts', '2d', createScriptPicker(viewport2d));

let rightPress: [number, number] | undefined;

stage.addEventListener('contextmenu', (event) => event.preventDefault());
stage.addEventListener('pointerdown', (event) => (rightPress = event.button === 2 ? [event.clientX, event.clientY] : undefined), true);
stage.addEventListener(
  'pointerup',
  (event) => {
    const from = rightPress;

    rightPress = undefined;
    if (!from || event.button !== 2 || Math.hypot(event.clientX - from[0], event.clientY - from[1]) > SCRIPT_CLICK_SLOP || (router.tool !== 'select' && router.tool !== 'scripts')) {
      return;
    }

    const view = scene ? overlays.viewport : viewport2d;
    const at = view?.toWorld(event.clientX, event.clientY);
    const beside = view?.toWorld(event.clientX + SCRIPT_PICK_PIXELS, event.clientY);
    if (at && router.tool === 'scripts' && scriptsTool.sendTestUnits(at[0], at[1])) {
      return;
    }

    const entries = at ? scriptsTool.listMapEntries(at[0], at[1], beside ? Math.hypot(beside[0] - at[0], beside[1] - at[1]) : SCRIPT_PICK_PIXELS) : [];

    if (entries.length) {
      openMenu(entries, { x: event.clientX, y: event.clientY }, canvas);
    }
  },
  true,
);

const toolStrip = createToolStrip((tool) => {
  applyTool(tool);
  announce(l10n.t('{0} tool', getTool(tool).label));
});

stage.append(toolStrip.element);

const applyTool = (next: MapToolId) => {
  const context = getToolContext();
  const tool = fitToolToView(next, context.view);

  router.setTool(tool);
  if (tool !== 'create') {
    layout.store.setTool(tool);
  }
  layout.showTab(getToolTab(tool));
  showScriptsTool(tool === 'scripts');
  info.hidden = tool === 'create' || (tool === 'scripts' && !isMapInfoTab);
  createPanel.setActive(tool === 'create');
  if (tool === 'create' && document.getElementById('infoPanel')!.hidden) {
    layout.toggle('info');
  }
  if (tool !== 'play') {
    playgroundPanel.stop();
  }
  if (tool === 'play' && scene) {
    living.start();
  } else {
    living.stop();
  }
  if (tool !== 'select') {
    selectTool3d.cancel();
    waterSelect.cancel();
    editAids.stop();
  }
  if (tool !== 'waypoints') {
    waypointTool.cancel();
  }
  if (tool !== 'areas') {
    areaTool.cancel();
  }
  if (tool !== 'water') {
    waterTool.cancel();
  }
  if (tool !== 'roads') {
    roadTool.cancel();
  } else {
    askRoadTypes();
  }
  if (tool !== 'terrain') {
    terrainTool.hide();
  }
  if (tool !== 'scatter') {
    scatterTool.hide();
  }
  showTerrainOverlay();
  showLayers();
  noteForcedLayers(tool);
  toolStrip.update(tool, context);
  showToolOptions();
  showHint();
  labelViews();
  scene?.requestDraw();
};

const infoTabs = document.getElementById('infoTabs')!;
const scriptsTab = document.getElementById('scriptsTab')!;
let isMapInfoTab = false;
let restorePanels: (() => void) | undefined;

const showInfoTab = (isInfo: boolean) => {
  isMapInfoTab = isInfo;
  for (const [id, isSelected] of [['tabInfo', isInfo], ['tabScripts', !isInfo]] as const) {
    const button = document.getElementById(id) as HTMLButtonElement;

    button.setAttribute('aria-selected', String(isSelected));
    button.tabIndex = isSelected ? 0 : -1;
  }
  info.hidden = !isInfo;
  scriptsTab.hidden = isInfo;
};

for (const [id, other, isInfo] of [['tabInfo', 'tabScripts', true], ['tabScripts', 'tabInfo', false]] as const) {
  const button = document.getElementById(id)!;

  button.onclick = () => showInfoTab(isInfo);
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      showInfoTab(!isInfo);
      document.getElementById(other)!.focus();
    }
  });
}

const showScriptsTool = (isOn: boolean) => {
  infoTabs.hidden = !isOn;
  document.getElementById('tabScript')!.hidden = !isOn;
  scriptsTool.setActive(isOn);
  if (scriptsTool.listTestPlaced().join() !== hiddenForTest) {
    showSceneObjects();
  }
  if (!isOn) {
    scriptsTab.hidden = true;
    restorePanels?.();
    restorePanels = undefined;
    return;
  }
  if (!restorePanels) {
    restorePanels = layout.holdPanels();
    layout.showPanel('objects');
    layout.showPanel('info');
    showInfoTab(false);
  }
};

let openCreateOnArrival = false;

const open3d = createOpen3dRequest();

const show3d = (isOn: boolean) => {
  if (isOn && isViewLocked) {
    showNotice(getViewLockReason());
    return;
  }
  lastView = scene?.getView() ?? lastView;
  selectTool3d.detach();
  overlays.detach();
  editAids.detach();
  minimap.detach();
  router.setHandler('select', '3d', undefined);
  router.setHandler('waypoints', '3d', undefined);
  router.setHandler('areas', '3d', undefined);
  router.setHandler('water', '3d', undefined);
  router.setHandler('terrain', '3d', undefined);
  router.setHandler('scatter', '3d', undefined);
  router.setHandler('scripts', '3d', undefined);
  removeCursorPass?.();
  removeCursorPass = undefined;
  removeGhostPass?.();
  removeGhostPass = undefined;
  living.stop();
  scene?.dispose();
  scene = undefined;
  playgroundPass = undefined;
  objectParticlePass = undefined;
  router.setHandler('play', '3d', undefined);
  playgroundPanel.stop();
  cancelDrag();
  showStatus('', NO_STATISTICS);
  if (isOn) {
    const outcome = open3d.ask(isMapShown, !!state.heights);

    if (outcome === 'wait') {
      showStatus(l10n.t('Loading map…'));
      announce(l10n.t('Loading map…'));
    } else if (outcome === 'noHeights') {
      showNotice(l10n.t('This map has no height map to draw in 3D'));
    }
    isOn = outcome === 'build';
  } else {
    open3d.drop();
  }
  if (isOn) {
    setMode(undefined);
    try {
      scene = createTerrainScene(
        stage,
        state.heights!,
        state.terrain,
        state.map.timeOfDay,
        showStatus,
        {
          requestModels: (templates) => vscode.postMessage({ kind: 'loadObjectModels', templates }),
          requestRoads: (names) => vscode.postMessage({ kind: 'loadRoads', names }),
          requestAssets: (names) => vscode.postMessage({ kind: 'loadTerrainAssets', names }),
        },
      );

      const shown = scene;

      heldOverrides.forEach((image, stem) => shown.overrideTexture(stem, image));
      if (shown.gl) {
        playgroundPass = createPlaygroundPass({
          gl: shown.gl,
          canvas: shown.canvas,
          onChange: () => shown.requestDraw(),
          groundHeight: (x, y) => shown.getGroundPoint(x, y)[2],
          isFrozen: () => shown.isPaused() || (router.tool !== 'play' && router.tool !== 'scripts'),
          isFaded: () => router.tool !== 'play',
          isHidden: () => !state.layers.playground,
          listLiving: () =>
            state.layers.objects ? [...living.listDrawn(), ...scriptsTool.listTestModels((x, y) => shown.getGroundPoint(x, y)[2])] : [],
          advanceLiving: (now, seconds) => living.advance(now, seconds),
        });
        objectParticlePass = createObjectParticlePass({
          gl: shown.gl,
          canvas: shown.canvas,
          listParticles: () => shown.listObjectParticles(),
          findSystem: (name) => playground.library.systems.get(name.toLowerCase()),
          requestSystems: (names) => loadEffects(names.map((name) => ({ name, list: false }))),
          getTextures: () => playground.textures,
          onChange: () => shown.requestFrame(),
        });
      }
    } catch (error) {
      scene?.dispose();
      scene = undefined;
      playgroundPass = undefined;
      objectParticlePass = undefined;
      showNotice(l10n.t('The 3D view cannot draw: {0}', describeError(error)));
      isOn = false;
    }
  }
  view2dButton.setAttribute('aria-checked', String(!isOn));
  view3dButton.setAttribute('aria-checked', String(isOn));
  view2dButton.tabIndex = isOn ? -1 : 0;
  view3dButton.tabIndex = isOn ? 0 : -1;
  canvas.hidden = isOn;
  layout.setView(isOn ? '3d' : '2d');
  if (scene) {
    scene.setLayers(getSceneLayers());
    if (lastView) {
      scene.setView(lastView);
    }
    vscode.postMessage({ kind: 'loadTerrainTextures' });
    askedTypeImages.clear();
    prepareMapBrush(getPaintedBrush());
    prepareMapBrush(scatterOptions.values.mapBrush);
    showSceneObjects();

    if (objectParticlePass) {
      scene.addPass(objectParticlePass);
      (window as unknown as { __mapParticles?: unknown }).__mapParticles = objectParticlePass.stats;
    }
    if (playgroundPass) {
      scene.addPass(playgroundPass);
      (window as unknown as { __playground?: unknown }).__playground = playgroundPass.stats;
    }
    playgroundPanel.attach(scene, (handler) => router.setHandler('play', '3d', handler));
    const selectHandler3d = selectTool3d.attach(scene);

    overlays.attach(scene);
    router.setHandler(
      'select',
      '3d',
      overlays.viewport
        ? waterSelect.wrap(selectHandler3d, {
            viewport: overlays.viewport,
            getTargetAt: (clientX, clientY) => selectTool3d.getTargetAt(clientX, clientY),
            isPlacing: () => selectTool3d.isPlacing(),
          })
        : selectHandler3d,
    );
    removeCursorPass = attachCursorPass(scene, () => (router.tool === 'terrain' ? terrainTool.cursor : router.tool === 'scatter' ? scatterTool.cursor : undefined));
    removeGhostPass = attachGhostPass(scene, () => (router.tool === 'scatter' ? scatterTool.ghost : undefined));
    editAids.attach(scene);
    minimap.attach(scene);
    if (overlays.viewport) {
      router.setHandler('waypoints', '3d', waypointTool.handlerFor(overlays.viewport));
      router.setHandler('areas', '3d', areaTool.handlerFor(overlays.viewport));
      router.setHandler('water', '3d', waterTool.handlerFor(overlays.viewport));
      router.setHandler('roads', '3d', roadTool.handlerFor(overlays.viewport));
      router.setHandler('terrain', '3d', markStrokes(terrainTool.handlerFor(overlays.viewport)));
      router.setHandler('scatter', '3d', markStrokes(scatterTool.handlerFor(overlays.viewport)));
      router.setHandler('scripts', '3d', createScriptPicker(overlays.viewport));
    }
    router.listen(scene.canvas, '3d');
    scene.setPointerClaim((event) => router.claimsPointer('3d', event));
  } else {
    if (isReliefStale && state.heights) {
      state.relief = buildRelief(state.heights);
      isReliefStale = false;
    }
    draw();
  }
  applyTool(layout.store.tool);
};

const playgroundPanel = createPlaygroundPanel(document.getElementById('playgroundTab')!, {
  open3d: () => {
    if (!scene) {
      show3d(true);
    }
    if (scene && router.tool !== 'play') {
      applyTool('play');
    }
    return scene;
  },
  getScene: () => scene,
  getPass: () => playgroundPass,
  getSides: () => state.map.sides,
  onSelectionChanged: () => addToMapRow.update(),
});

const addToMapRow = createAddToMapRow({
  listSelection: () => playgroundPanel.listSelection(),
  getMap: () => state.map,
  isReadOnly: () => state.readOnly,
  onAdded: () => {
    playgroundPanel.removeSelection();
    applyTool('select');
  },
});

document.getElementById('playgroundTab')!.prepend(addToMapRow.element);

view2dButton.onclick = () => !isViewLocked && (scene || open3d.isHeld) && show3d(false);
view3dButton.onclick = () => !scene && show3d(true);
document.getElementById('viewSwitch')!.addEventListener('keydown', (event) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    if (isViewLocked) {
      showNotice(getViewLockReason());
      return;
    }
    show3d(!scene && !open3d.isHeld);
    (scene ? view3dButton : view2dButton).focus();
  }
});
document.getElementById('popout')!.onclick = () => vscode.postMessage({ kind: 'popOut' });
window.addEventListener('unload', () => scene?.dispose());

const outliner = createOutliner(objectList, document.getElementById('filter') as HTMLInputElement, {
  getSelection: () => state.selection,
  setSelection: (selection) => actions.setSelection(selection),
  goTo: (id) => actions.goTo(id),
  rename: () => {
    const field = objectDetails.querySelector<HTMLInputElement>(`input.${RENAME_FIELD_CLASS}, input[aria-label="${l10n.t('Name')}"]`);

    if (field && !field.disabled) {
      field.focus();
      field.select();
    }
  },
  deleteSelected,
  duplicateSelected: () => runSelectKey({ kind: 'duplicate' }, () => {}),
});

document.getElementById('kindsMenu')!.replaceWith(outliner.kindsMenu);
outliner.kindsMenu.id = 'kindsMenu';

const mapCheckChip = document.getElementById('mapCheckChip') as HTMLButtonElement;

const armStart = (player: number) => {
  waypointOptions.setStart(player);
  applyTool('waypoints');
  announce(l10n.t('Click the map to place Player_{0}_Start', player));
};

const showMapCheck = () => {
  showInfo(actions.goToPoint, armStart, () => applyTool('scripts'));
  document.querySelector('#info details.map-check')?.after(debugView.createSection());
  showMapCheckChip(mapCheckChip, getMapCheckReport());
};
const replaceButton = Object.assign(document.createElement('button'), {
  type: 'button',
  textContent: l10n.t('Replace…'),
  title: l10n.t('Replace a template on the selected objects or on every object of it'),
  className: 'check-menu-button',
});

replaceButton.onclick = () => replaceForm.open((document.getElementById('filter') as HTMLInputElement).value);
outliner.kindsMenu.after(replaceButton);
outliner.kindsMenu.parentElement!.after(replaceForm.element);

const refresh = () => {
  showMapCheck();
  debugView.update();
  outliner.update(state.map);
  showInspector(actions);
  scriptsTool.update();
  draw();
  showSceneObjects();
  overlays.invalidate();
  showHint();
  labelViews();
};

let waterPreviewFrame = 0;

const actions: MapActions = {
  setSelection(selection) {
    state.selection = selection;
    areaTool.forgetActivePoint();
    outliner.showSelection();
    showInspector(actions);
    draw();
    showSceneObjects();
    selectTool3d.repaint();
    overlays.invalidate();
    showHint();
    labelViews();
    announce(describeSelection(selection));
  },
  select(index) {
    actions.setSelection(new Set(index === undefined ? [] : [toObjectId(index)]));
  },
  flyTo(index) {
    scene?.flyTo(index);
  },
  goTo(id) {
    const thing = parseThingId(id);
    const centre = getThingCentre(state.map, state.terrain, id);

    if (!thing || !centre) {
      announce(l10n.t('This one has no place to go to'));
      return;
    }
    if (scene && thing.kind === 'object') {
      scene.flyTo(thing.index);
    } else if (scene) {
      scene.flyToPoint(scene.getGroundPoint(centre[0], centre[1]));
    } else {
      announce(l10n.t('At {0}, {1}', Math.round(centre[0]), Math.round(centre[1])));
    }
  },
  previewWater() {
    cancelAnimationFrame(waterPreviewFrame);
    waterPreviewFrame = requestAnimationFrame(() => {
      scene?.setWater();
      draw();
      overlays.invalidate();
    });
  },
  goToPoint(x, y) {
    if (scene) {
      scene.flyToPoint(scene.getGroundPoint(x, y));
    } else {
      announce(l10n.t('At {0}, {1}', Math.round(x), Math.round(y)));
    }
  },
  frameSelection() {
    selectTool3d.frameSelection();
  },
  selectArea(index) {
    actions.setSelection(new Set(index === undefined ? [] : [toAreaId(index)]));
  },
  setMode(mode) {
    if (mode && scene) {
      show3d(false);
    }
    setMode(mode);
  },
};

const templateInput = document.getElementById('template') as HTMLInputElement;
const startPlace = () => {
  const template = templateInput.value.trim();

  if (!template) {
    showNotice(l10n.t('Pick an object template to place'));
    return;
  }
  if (scene) {
    applyTool('select');
    selectTool3d.startPlacing(template);
    return;
  }
  setMode({ kind: 'place', template });
};

const pickTool = (tool: MapToolId) => {
  if (state.readOnly) {
    showNotice(READ_ONLY_NOTICE);
    return;
  }
  applyTool(tool);
  announce(l10n.t('{0} tool', getTool(tool).label));
};

document.getElementById('placeObject')!.onclick = () => startPlace();
templateInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !state.readOnly) {
    event.preventDefault();
    startPlace();
  }
});
document.getElementById('placeWaypoint')!.onclick = () => pickTool('waypoints');
document.getElementById('placeArea')!.onclick = () => pickTool('areas');
document.getElementById('finishMode')!.onclick = () =>
  router.tool === 'water' ? waterTool.finish() : router.tool === 'roads' ? roadTool.finish() : areaTool.finish();
document.getElementById('cancelMode')!.onclick = () => {
  setMode(undefined);
  areaTool.cancel();
  waterTool.cancel();
  roadTool.cancel();
  showModebar();
};
fillList('propertyKeys', [...OBJECT_PROPERTY_TYPES.keys()]);

const previewSettings = createPreviewSettings(
  seedMarkersLayer(readKeptSettings()),
  (settings) => vscode.postMessage({ kind: 'keepSettings', settings }),
  createStateSlot(vscode, 'settings'),
);
const layerSettings = previewSettings.section(LAYER_SECTION, LAYER_SETTINGS);
const labelSettings = previewSettings.section(LABEL_SECTION, LABEL_SETTINGS);

state.areaNames = labelSettings.values.areaNames;

const showLayers = () => {
  state.layers = getShownLayers(layerSettings.values as MapLayers, router.tool);

  draw();
  scene?.setLayers(getSceneLayers());
  overlays.invalidate();
};

const openInfoSection = (className: string) => {
  if (layout.store.isImmersive) {
    layout.toggle('immersive');
  }
  if (!layout.store.layout.info) {
    layout.toggle('info');
  }
  const section = document.querySelector<HTMLDetailsElement>(`#info details.${className}`);

  if (section) {
    section.open = true;
    section.scrollIntoView({ block: 'nearest' });
    section.querySelector('summary')?.focus();
  }
};

mapCheckChip.addEventListener('click', () => openInfoSection('map-check'));

const notedTools = new Set<MapToolId>();

const noteForcedLayers = (tool: MapToolId) => {
  const notice = notedTools.has(tool) ? undefined : describeForcedLayers(layerSettings.values as MapLayers, tool, getTool(tool).label);

  if (notice) {
    notedTools.add(tool);
    showNotice(notice);
    announce(notice);
  }
};

const keptPlayground = createStateSlot(vscode, 'playground');
let keptText = '';

setInterval(() => {
  const kept = toKeptPlayground(!!scene, scene?.getView() ?? lastView, playground.instances);
  const text = JSON.stringify(kept);

  if (text !== keptText) {
    keptText = text;
    keptPlayground.setState(kept);
  }
}, KEEP_INTERVAL_MS);

const restorePlayground = () => {
  const kept = readKeptPlayground(keptPlayground.getState());

  if (!kept) {
    return;
  }
  lastView = kept.view ?? lastView;
  playgroundPanel.restore(kept.instances);
  if (kept.is3d) {
    show3d(true);
  }
};

const layout = attachBarToggles(
  createLayoutStore(createStateSlot(vscode, 'layout'), previewSettings.section(PANEL_SECTION, PANEL_SETTINGS)),
  () => {
    draw();
    scene?.requestDraw();
  },
  (tab) => {
    if (tab === 'playground' && scene && router.tool !== 'play') {
      applyTool('play');
    }
  },
);

state.layers = getShownLayers(layerSettings.values as MapLayers, router.tool);

const listLayerItems = (): CheckMenuItem[] => {
  const shown = new Set(VIEW_LAYERS[scene ? '3d' : '2d']);
  const groups = LAYER_GROUPS.map((group) => group.filter((name) => shown.has(name))).filter((group) => group.length);
  const items: CheckMenuItem[] = groups.flatMap((group, at) =>
    group.map((name, index): CheckMenuItem => {
      const isForced = isLayerForced(name, router.tool);

      return {
        label: isForced ? l10n.t('{0} (shown by tool)', LAYER_LABELS[name]) : LAYER_LABELS[name],
        isChecked: isForced || layerSettings.values[name],
        isDisabled: isForced,
        isSeparated: at > 0 && index === 0,
        onSelect: () => {
          layerSettings.set(name, !layerSettings.values[name]);
          showLayers();
        },
      };
    }),
  );

  return [
    ...items,
    ...AREA_NAME_MODES.map(({ mode, label }, index): CheckMenuItem => ({
      label: l10n.t('Area names: {0}', label),
      isChecked: state.areaNames === mode,
      isRadio: true,
      isSeparated: index === 0,
      onSelect: () => {
        state.areaNames = mode;
        labelSettings.set('areaNames', mode);
        draw();
        overlays.invalidate();
      },
    })),
  ];
};

const layersMenu = createCheckMenu(l10n.t('Layers'), l10n.t('What the map draws over the terrain'), listLayerItems);

document.getElementById('layersMenu')!.replaceWith(layersMenu.element);
layersMenu.element.id = 'layersMenu';

const hideLockMenu = createCheckMenu(l10n.t('Hide and lock'), l10n.t('Hide or lock kinds of thing, or things one by one; kept until the map is closed, never saved'), () =>
  listHideLockItems(state.hideLock, applyHideLock),
);

layersMenu.element.after(hideLockMenu.element);

const debugMenu = createCheckMenu(l10n.t('Debug'), l10n.t('Draw the map\'s visible flaws: unreachable ground, hard texture edges, visible water edges and more'), () =>
  debugView.listMenuItems(),
);

debugMenu.element.id = 'debugMenu';
hideLockMenu.element.after(debugMenu.element);

const selectAll = () => {
  if (router.tool === 'play') {
    playgroundPanel.selectAll();
    labelViews();
    return;
  }

  const isShown = (index: number) => {
    const object = state.map.objects[index];

    return (
      isObjectPickable(state.hideLockIndex, index) &&
      (isStart(object) ? state.layers.starts : isWaypoint(object) ? state.layers.waypoints : state.layers.objects)
    );
  };
  const isOfTool = (index: number) => router.tool !== 'waypoints' || isWaypoint(state.map.objects[index]);

  actions.setSelection(
    new Set<MapThingId>([
      ...(router.tool === 'areas' ? [] : state.map.objects.map((object) => object.index).filter((index) => isShown(index) && isOfTool(index)).map(toObjectId)),
      ...(state.layers.areas && router.tool !== 'waypoints'
        ? state.map.triggerAreas.flatMap((_, index) => (isAreaPickable(state.hideLockIndex, index) ? [toAreaId(index)] : []))
        : []),
    ]),
  );
};

const selectNone = () => {
  if (router.tool === 'play') {
    playgroundPanel.clearSelection();
    labelViews();
  } else {
    actions.setSelection(new Set());
  }
};

window.addEventListener(
  'keydown',
  (event) => {
    if (isInOpenOptionMenu(event.target) || (event.target as Element).closest?.('.menu, .script-popover')) {
      return;
    }
    if (!isTyping() && (selectTool3d.takeAxisKey(event) || takeAxisKey2d(event))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (router.tool === 'scripts' && scriptsTool.keydown(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (router.tool === 'scripts' && event.key !== 'Escape' && (event.ctrlKey || event.metaKey || event.altKey || event.key === 'Delete') && (event.target as Element).closest?.('.script-tree, .script-line')) {
      return;
    }

    const action = getPageKeyAction(event, isTyping(), getToolContext());

    if (action) {
      if (action.kind === 'tool' && action.tool === 'water' && router.tool === 'water') {
        waterTool.cycleSubTool();
      } else if (action.kind === 'tool') {
        applyTool(action.tool);
        announce(l10n.t('{0} tool', getTool(action.tool).label));
      } else if (action.kind === 'toolRefused') {
        const isReadOnlyRefusal = getTool(action.tool).isBuilt && isToolShown(action.tool, getToolContext().view);

        showNotice(isReadOnlyRefusal ? READ_ONLY_NOTICE : formatToolTitle(action.tool, getToolContext()));
      } else if (action.kind === 'selectAll') {
        selectAll();
      } else {
        selectNone();
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping()) {
      return;
    }
    if (event.code === 'KeyZ' && !event.repeat) {
      layout.toggle('immersive');
    } else if (event.code === 'KeyK' && !event.repeat && !event.shiftKey) {
      toggleTerrainOverlay();
    } else if (event.key === 'Escape') {
      if ((event.target as Element).closest?.('.check-menu, .option-menu, .rename-guard') || playgroundPanel.isDragging()) {
        return;
      }

      const isPlay = router.tool === 'play';
      const step = getEscapeStep({
        isHelpOpen: !!scene && scene.closeHelp(),
        hasDrawer: !!layout.store.drawer,
        isPlacing:
          !!state.mode ||
          !!state.drag ||
          playgroundPanel.isPlacing() ||
          selectTool3d.isBusy() ||
          waterSelect.isBusy() ||
          waypointTool.isBusy() ||
          areaTool.isBusy() ||
          waterTool.isBusy() ||
          roadTool.isBusy() ||
          terrainTool.isBusy() ||
          scatterTool.isBusy(),
        hasSelection: isPlay ? playgroundPanel.hasSelection() : state.selection.size > 0,
        isToolLeavable: router.tool !== 'select',
        isImmersive: layout.store.isImmersive,
      });

      if (step === 'drawer') {
        layout.closeDrawer();
      } else if (step === 'placing') {
        selectTool3d.cancel();
        waterSelect.cancel();
        waypointTool.cancel();
        areaTool.cancel();
        waterTool.cancel();
        roadTool.cancel();
        terrainTool.cancel();
        scatterTool.cancel();
        cancelDrag();
        setMode(undefined);
        showModebar();
        playgroundPanel.stop();
        scene?.requestDraw();
      } else if (step === 'selection') {
        selectNone();
      } else if (step === 'tool') {
        applyTool('select');
        announce(l10n.t('Select tool'));
      } else if (step === 'immersive') {
        layout.toggle('immersive');
      } else if (!step) {
        return;
      }
    } else {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  true,
);
window.addEventListener(
  'keydown',
  (event) => {
    if (isTyping() || state.readOnly || isOnControl(event.target) || isInOpenOptionMenu(event.target)) {
      return;
    }

    const tool =
      router.tool === 'waypoints'
        ? waypointTool
        : router.tool === 'areas'
          ? areaTool
          : router.tool === 'water'
            ? waterTool
          : router.tool === 'roads'
            ? roadTool
          : router.tool === 'terrain'
            ? terrainTool
            : router.tool === 'scatter'
              ? scatterTool
              : router.tool === 'select'
                ? waterSelect
                : undefined;

    if (tool?.keydown(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      showHint();
    }
  },
  true,
);
window.addEventListener('keyup', (event) => {
  if (router.tool === 'terrain') {
    terrainTool.keyup(event);
  } else if (router.tool === 'scatter') {
    scatterTool.keyup(event);
  }
});
listenToCanvas(
  actions,
  router,
  selectOptions,
  (handler) => waterSelect.wrap(handler, { viewport: viewport2d, getTargetAt: getSelectTargetAt2d, isPlacing: () => !!state.mode }),
  (text) => {
    dragHint = text ?? '';
    showHint();
  },
);

new ResizeObserver(() => draw()).observe(canvas.parentElement!);

const listOwnerNames = (): string[] =>
  [
    ...new Set([
      ...state.map.objects.map(getOwner).filter(Boolean),
      ...state.map.teams
        .map((team) => team.find((entry) => entry.key === 'teamName')?.value.value)
        .filter(Boolean)
        .map(String),
    ]),
  ].sort();

let templateNames: readonly string[] = [];

let mapCheckTimer: ReturnType<typeof setTimeout> | undefined;
const scheduleMapCheck = () => {
  clearTimeout(mapCheckTimer);
  mapCheckTimer = setTimeout(() => isMapShown && showMapCheck(), 250);
};

const describeWaterShape = ({ water, rivers, waves }: Pick<TerrainView, 'water' | 'rivers' | 'waves'>): string =>
  JSON.stringify([water.map(({ height, points }) => [height, points]), rivers.map(({ height, lines }) => [height, lines]), waves.map(({ points }) => points)]);
let waterShape = '';

let isMapShown = false;
const heldRequests: PlaygroundRequest[] = [];

window.addEventListener('message', ({ data }: MessageEvent<MapToPage>) => {
  if (data.kind === 'critters') {
    living.receive(data.critters);
    return;
  }
  if (data.kind === 'forgetPlayground') {
    living.forget();
  }
  if (receivePlayground(data)) {
    scene?.requestDraw();
    return;
  }
  if (data.kind === 'openPlayground') {
    if (isMapShown) {
      playgroundPanel.openRequest(data.request);
    } else {
      heldRequests.push(data.request);
    }
    return;
  }
  if (data.kind === 'popped') {
    layout.setPopped(true);
    applyTool(layout.store.tool);
    return;
  }
  if (data.kind === 'catalogue') {
    catalogueSection.setCatalogue(data.catalogue, data.user, data.note);
    return;
  }
  if (data.kind === 'brushes') {
    mapBrushes = data.brushes;
    if (!getPaintedBrush()) {
      terrainOptions.values.mapBrushName = undefined;
    }
    terrainOptions.refresh();
    requestSortings();
    if (pendingArm && mapBrushes.some((mapBrush) => mapBrush.name === pendingArm)) {
      armBrush(pendingArm);
      return;
    }
    armedBrush = mapBrushes.some((mapBrush) => mapBrush.name === armedBrush) ? armedBrush : undefined;
    scatterOptions.setBrushes(mapBrushes, armedBrush);
    brushesSection.setBrushes(mapBrushes, armedBrush);
    return;
  }
  if (data.kind === 'scriptChoices') {
    scriptsTool.setChoices(data.choices);
    return;
  }
  if (data.kind === 'clipboardText') {
    if (scriptsTool.receiveClipboard(data.text)) {
      return;
    }
    editAids.receiveClipboard(data.text);
    return;
  }
  if (data.kind === 'toggleLayout') {
    layout.toggle(data.target);
    return;
  }
  if (data.kind === 'createState' || data.kind === 'createMapCache' || data.kind === 'createGenerator' || data.kind === 'createPresets' || data.kind === 'createDone' || data.kind === 'createSketchImage') {
    createPanel.receive(data);
    if (data.kind === 'createState' && data.isOpening) {
      openCreateOnArrival = true;
      if (isMapShown) {
        applyTool('create');
      }
    }
    return;
  }
  if (data.kind === 'scriptInfo') {
    scriptsTool.setInfo(data);
    return;
  }
  if (data.kind === 'openScripts') {
    applyTool('scripts');
    if (data.search) {
      scriptsTool.find();
    } else if (data.test) {
      scriptsTool.toggleTest();
    }
    return;
  }
  if (data.kind === 'showScript') {
    if (router.tool === 'scripts') {
      scriptsTool.follow(data.path);
    }
    return;
  }
  if (data.kind === 'sound') {
    void pageSoundPlayer.receive(data);
    return;
  }
  if (data.kind === 'terrainPatch') {
    terrainEdits.receive(data);
    if (data.cliffRecords && router.tool === 'terrain') {
      terrainOptions.refresh();
    }
    scheduleMapCheck();
    return;
  }
  if (data.kind === 'water') {
    if (state.terrain) {
      Object.assign(state.terrain, { water: data.water, rivers: data.rivers, waves: data.waves });
      scene?.setWater();

      const shape = describeWaterShape(data);
      const isMoved = shape !== waterShape;

      waterShape = shape;
      if (!data.views) {
        debugView.update();
        return;
      }
      Object.assign(state.map, data.views);
      outliner.update(state.map);
      showInspector(actions);
      draw();
      overlays.invalidate();
      if (isMoved) {
        debugView.update();
        scheduleMapCheck();
      }
    }
    return;
  }
  if (data.kind === 'terrainClasses') {
    receiveTextureClasses(data.textureClasses);
    return;
  }
  if (data.kind === 'roadTypes') {
    roadOptions.values.template ??= listRoadSegments(state.map.objects)[0]?.template;
    roadOptions.setRoadTypes(data.names);
    return;
  }
  if (data.kind === 'terrainImages') {
    void textureImportDialog.open(data.files);
    return;
  }
  if (data.kind === 'importTargets') {
    textureImportDialog.receiveTargets(data.targets, data.takenTextures);
    return;
  }
  if (data.kind === 'terrainImport') {
    if (data.isError || !data.names.length) {
      setAddedTexture(undefined);
    } else {
      const added = data.names[0].toLowerCase();
      const index = (state.terrain?.textures?.textureClasses ?? []).findIndex((entry) => entry.name.toLowerCase() === added);

      setAddedTexture(index >= 0 ? undefined : data.names[0]);
      if (index >= 0) {
        terrainOptions.values.textureClass = index;
        terrainOptions.values.mapBrushName = undefined;
        terrainOptions.refresh();
      }
    }
    textureImportDialog.receiveResult(data);
    if (data.message && !textureImportDialog.isOpen) {
      showNotice(data.message);
    }
    announce(data.message);
    return;
  }
  if (data.kind === 'terrainTypes') {
    terrainTypes = data.names;
    texturePicker.refresh();
    terrainOptions.refresh();
    return;
  }
  if (data.kind === 'editApplied') {
    if (!awaitedEdits.settle(data.id, data.error)) {
      scatterEdits.delete(data.id);
    }
    return;
  }
  if (data.kind === 'terrainApplied') {
    terrainEdits.settle(data);
    scheduleMapCheck();
    return;
  }
  if (data.kind === 'terrainTypeTexture') {
    askedTypeImages.delete(data.name.toLowerCase());
    scene?.preloadTexture(data);
    return;
  }
  if (data.kind === 'textureClassWidth') {
    classWidths.receive(data);
    if (data.refusal !== undefined && data.name.toLowerCase() === addedTextureName?.toLowerCase()) {
      setAddedTexture(undefined);
    }
    return;
  }
  if (data.kind === 'textureThumbnail') {
    textureThumbnails.receive(data);
    return;
  }
  if (data.kind === 'textureOverride') {
    if (data.image) {
      heldOverrides.set(data.stem, data.image);
    } else {
      heldOverrides.delete(data.stem);
    }
    scene?.overrideTexture(data.stem, data.image);
    return;
  }
  if (data.kind === 'terrainTexture') {
    scene?.receiveTexture(data);
    if (data.isReplacing) {
      textureThumbnails.refresh(data.name);
      classWidths.forget(data.name);
    }
    noteTerrainTexture(data);
    if (data.missing && isMapShown) {
      showMapCheck();
    }
    return;
  }
  if (data.kind === 'mapCheckFacts') {
    receiveCheckFacts(data);
    terrainOverlay.update();
    overlays.redraw();
    if (isMapShown) {
      showMapCheck();
    }
    return;
  }
  if (data.kind === 'mapStrings') {
    receiveMapStrings(data);
    if (isMapShown) {
      showMapCheck();
    }
    return;
  }
  if (data.kind === 'terrainAsset') {
    scene?.receiveAsset(data);
    return;
  }
  if (data.kind === 'waterChoices') {
    receiveWaterChoices(data.choices);
    return;
  }
  if (data.kind === 'waterSettings') {
    scene?.receiveWaterSettings(data);
    return;
  }
  if (data.kind === 'objectModel' || (data.kind === 'forgetObjectTextures' && data.forThumbnail)) {
    if (data.forThumbnail) {
      modelThumbnails.receive(data);
    } else if (data.kind === 'objectModel') {
      scene?.receiveObjectModel(data);
    }
    return;
  }
  if (data.kind === 'palettes') {
    palettePanel.setPalettes(data.palettes);
    return;
  }
  if (data.kind === 'templateSortings') {
    templateSortings = new Map(Object.entries(data.sortings).map(([name, sorting]) => [name.toLowerCase(), sorting]));
    brushesSection.templatePicker?.refresh();
    palettePanel.templatePicker?.refresh();
    catalogueSection.templatePicker?.refresh();
    return;
  }
  if (data.kind === 'forgetObjectTextures') {
    scene?.forgetObjectTextures();
    return;
  }
  if (data.kind === 'roadStyles') {
    scene?.receiveRoadStyles(data);
    return;
  }
  if (data.kind === 'map') {
    state.map = data.map;
    state.readOnly = Boolean(data.readOnly);
    document.body.classList.toggle('readonly', state.readOnly);
    if (data.templates) {
      templateNames = data.templates;
      fillList('templates', data.templates);
      setTemplateNames(data.templates);
      playgroundPanel.setTemplates(data.templates);
      window.dispatchEvent(new Event('bigfs-script-choices'));
    }
    if (data.fxLists) {
      playgroundPanel.setFxLists(data.fxLists);
    }
    if (data.heights) {
      terrainEdits.setSequence(data.terrainSequence);
      state.heights = data.heights;
      state.relief = buildRelief(data.heights);
      state.terrain = data.terrain;
      waterShape = data.terrain ? describeWaterShape(data.terrain) : '';
      waterOptions.takeWaveDefaults(data.terrain?.waves[0]);
      terrainOverlay.reset();
      terrainOverlay.update();
      debugView.noteTerrainChanged();
    }
    state.selection = pruneSelection(state.selection, {
      object: state.map.objects.length,
      area: state.map.triggerAreas.length,
      water: state.map.water.length,
      river: state.map.rivers.length,
      wave: state.map.waves.length,
      road: pairRoadSegments(state.map.objects).length,
    });
    const arrived = settlePendingAdditions();

    if (arrived) {
      state.selection = new Set(arrived.indexes.map(toObjectId));
      arrived.onArrived?.();
    }
    state.hideLockIndex = indexHideLock(state.hideLock, state.map);
    if (data.heights) {
      minimap.invalidate();
    }
    fillList('owners', listOwnerNames());
    playgroundPanel.showOwners();
    addToMapRow.update();
    refresh();
    toolStrip.update(router.tool, getToolContext());
    if (!isMapShown) {
      applyTool(openCreateOnArrival ? 'create' : layout.store.tool);
      restorePlayground();
    }
    createPanel.refresh();
    if (isMapShown && data.heights && scene) {
      show3d(false);
      show3d(true);
    }
    isMapShown = true;
    if (open3d.takeHeld() && !scene) {
      show3d(true);
    }
    [...(data.playgrounds ?? []), ...heldRequests.splice(0)].forEach((request) => playgroundPanel.openRequest(request));
  } else if (data.kind === 'emptyMap') {
    if (open3d.takeHeld()) {
      showStatus('');
    }
    showEmptyMap();
  } else if (data.kind === 'notice' || data.kind === 'error') {
    showNotice(data.message);
    announce(data.message);
  }
});

vscode.postMessage({ kind: 'ready' });
