import type { ScriptChoices } from '../../game/mapScripts/listScriptChoices';
import type { ScriptInfo } from '../../game/mapScripts/readScriptInfo';
import type { WaterChoices } from '../../game/terrain/waterAssetChoices';
import type { PlaySoundRequest, SoundReply } from '../../core/soundClip';
import type { MapCheckFacts, ObjectLimits } from '../../formats/map/mapCheck';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { MapEdit } from '../../formats/map/mapEdit';
import type { MapEnvironment } from '../../formats/map/mapEnvironment';
import type { AddedBlendRecords, TerrainPatch, TerrainRectValues } from '../../formats/map/mapTerrain';
import type {
  DictValue,
  MapLight,
  MapLighting,
  MapWaypointLink,
} from '../../formats/map/mapFile';
import type { ScriptReference } from '../../formats/map/mapScriptRefs';
import type { MapRiver, MapStandingWater, MapStandingWave } from '../../formats/map/mapWater';
import type { FxListDef } from '../../formats/particles/particleIni';
import type { ParticleDef } from '../../formats/particles/particleDef';
import type { TextureThumbnailMessage } from '../shared/textureThumbnails';
import type { StaticModel } from '../../formats/w3d/bakeStaticModel';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import type { PlayerColour } from '../../formats/w3d/w3dHouseColour';
import type { ModelScene, SceneSkeleton } from '../../formats/w3d/w3dScene';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import type { CritterTemplate } from '../../game/objects/animalWander';
import type { AbilityGroup } from '../../game/objects/objectAbilities';
import type { ObjectComposition } from '../../game/objects/objectComposition';
import type { ObjectScene } from '../../game/objects/objectScene';
import type { UnitProfile } from '../../game/objects/unitProfile';
import type { SentTextures } from '../../formats/w3d/w3dSceneTransfer';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import type { MergedCatalogue, UserCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import type { MapPalette } from '../../game/mapbrush/mapPalette';
import type { AnimationMode } from '../../game/terrain/ambientMotion';
import type { TerrainSource } from '../../game/terrain/terrainChunk';
import type { ImportedTerrainTexture } from '../../game/terrain/terrainTypeImport';
import type { WaterMaterial, WaterSkySet } from '../../game/terrain/waterShader';
import type { ScriptTreeNode } from '../shared/scriptTreeText';
import type { LayoutTarget } from './barLayout';

import type { GeneratorBiomeChoice, GeneratorPresetList } from './generator/generatorProtocol';
import type { BaseSetup } from '../../game/mapgen/baseSetup';
import type { GeneratorBudget, GeneratorRules } from '../../game/mapgen/generatorBackend';
import type { ResolvedObjectSets } from '../../game/mapgen/world/objectSets';
import type { RetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import type { PanelSettings } from '../../game/mapgen/panelGenerator';
import type { LayoutSketch } from '../../game/mapgen/sketch/layoutSketch';
import type { TextureOverrideMessage } from '../shared/textureOverrideMessage';

export type { GeneratorBiomeChoice, GeneratorPresetList };

export interface CreateStateMessage {
  kind: 'createState';
  isUntitled: boolean;
  setup: BaseSetup;
  isGenerationOn: boolean;
  isGenerated: boolean;
  settings?: PanelSettings;
  sketch?: LayoutSketch;
  isOpening?: boolean;
  refusal?: string;
  addToMapCache: boolean;
}

export interface CreateDoneMessage {
  kind: 'createDone';
  report: string;
  isGenerated: boolean;
}

export interface CreateGeneratorMessage {
  kind: 'createGenerator';
  label: string;
  defaults: PanelSettings;
  rules: GeneratorRules;
  rulesNote: string;
  biomes: GeneratorBiomeChoice[];
  objects: ResolvedObjectSets;
  budget: GeneratorBudget;
  presets: GeneratorPresetList;
  usage: RetailUsageTable;
  catalogue?: Catalogue;
  isShipped?: boolean;
}

export interface DictEntryView {
  key: string;
  value: DictValue;
}

export interface ObjectView {
  index: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  flags: number;
  template: string;
  properties: DictEntryView[];
}

export interface TriggerAreaView {
  name: string;
  id: number;
  points: [number, number][];
}

export interface WaterThingView {
  name: string;
  height: number | undefined;
  points: number;
}

export interface MapView {
  compression: 'ear' | 'none';
  worldInfo: DictEntryView[];
  timeOfDay: number | undefined;
  lights: MapLight[] | undefined;
  teams: DictEntryView[][];
  scripts: ScriptTreeNode[][];
  cameras: string[];
  triggerAreas: TriggerAreaView[];
  waypointLinks: MapWaypointLink[];
  sides: DictEntryView[][];
  objects: ObjectView[];
  scriptReferences: ScriptReference[];
  water: WaterThingView[];
  rivers: WaterThingView[];
  waves: WaterThingView[];
  allLights: MapLight[][] | undefined;
  lightingFacts?: Pick<MapLighting, 'shadowColor' | 'noCloudFactor'>;
  environment: MapEnvironment | undefined;
  chunks: { name: string; version: number; size: number }[];
  problems: string[];
  mpPositionCount?: number;
}

export interface HeightsView {
  width: number;
  height: number;
  border: number;
  boundaries: [number, number][];
  samples: ArrayLike<number>;
}

export type WaterView = MapStandingWater;

export interface TerrainView {
  verticalScale: number;
  textures: TerrainSource['textures'];
  water: WaterView[];
  rivers: MapRiver[];
  waves: MapStandingWave[];
  lights: MapLight[][] | undefined;
  objectLights: MapLight[][] | undefined;
  overbright: number | undefined;
  noCloudFactor?: [number, number, number];
  environment: MapEnvironment | undefined;
  passability?: PassabilityView;
}

export interface PassabilityView {
  version: number;
  planes: number;
  flags: Uint8Array;
  flammability?: Uint8Array;
}

export interface MapMessage {
  kind: 'map';
  readOnly: boolean;
  templates: string[] | undefined;
  fxLists?: string[];
  playgrounds?: PlaygroundRequest[];
  map: MapView;
  heights: HeightsView | undefined;
  terrain: TerrainView | undefined;
  terrainSequence?: number;
}

export interface TerrainTextureMessage {
  kind: 'terrainTexture';
  textureClass: number;
  name: string;
  path: string | undefined;
  bytes: Uint8Array | undefined;
  missing: string | undefined;
  normalPath?: string;
  normalBytes?: Uint8Array;
  isReplacing?: boolean;
}

export interface TerrainAssetMessage {
  kind: 'terrainAsset';
  name: string;
  path: string | undefined;
  bytes: Uint8Array | undefined;
  missing: string | undefined;
}

export type { TextureThumbnailMessage };

export interface TerrainTypeTextureMessage extends Omit<TerrainTextureMessage, 'kind' | 'textureClass' | 'isReplacing'> {
  kind: 'terrainTypeTexture';
}

export interface TextureClassWidthMessage {
  kind: 'textureClassWidth';
  name: string;
  width?: number;
  refusal?: string;
}

export interface TerrainImageFile {
  name: string;
  bytes: Uint8Array;
}

export interface ImportTargetView {
  kind: 'folder' | 'archive';
  fsPath: string;
  label: string;
}

export type ImportTargetChoice = { kind: 'folder' | 'archive'; fsPath: string } | 'ask';

export interface WaterSettingsMessage {
  kind: 'waterSettings';
  sets: WaterSkySet[];
  transparency: { depth: number; minOpacity: number } | undefined;
  materials: { fxShader: string; material: WaterMaterial }[];
  problems: string[];
}

export interface IdlePlayback {
  animation: W3dAnimation;
  skeleton: SceneSkeleton;
  mode: AnimationMode;
  start: number;
}

export interface ParticleOrigin {
  system: string;
  origin: [number, number, number];
}

export interface ObjectModelMessage {
  kind: 'objectModel';
  template: string;
  model?: SentTextures<StaticModel>;
  anchor?: [number, number];
  sways?: boolean;
  idle?: IdlePlayback;
  particles?: ParticleOrigin[];
  reason?: string;
  notes: string[];
  forThumbnail?: boolean;
}

export interface RoadStyleView {
  name: string;
  width: number | undefined;
  widthInTexture: number | undefined;
  texture: string | undefined;
}

export interface RoadStylesMessage {
  kind: 'roadStyles';
  roads: RoadStyleView[];
}

export interface PlaygroundRequest {
  template?: string;
  effect?: { name: string; list: boolean };
}

export interface PlaygroundObjectMessage {
  kind: 'playgroundObject';
  template: string;
  scene?: ObjectScene;
  unit?: UnitProfile;
  reason?: string;
}

export interface PlaygroundAbilitiesMessage {
  kind: 'playgroundAbilities';
  template: string;
  groups: AbilityGroup[];
}

export interface PlaygroundCompositionMessage {
  kind: 'playgroundComposition';
  template: string;
  conditions: string;
  shared: string;
  composition: ObjectComposition;
}

export interface PlaygroundEffectsMessage {
  kind: 'playgroundEffects';
  systems: Record<string, ParticleDef>;
  fxLists: Record<string, FxListDef>;
  textures: Record<string, string | null>;
}

export interface PlaygroundModelMessage {
  kind: 'playgroundModel';
  name: string;
  textures?: TextureLayers;
  scene?: SentTextures<ModelScene>;
  error?: string;
}

export interface PlaygroundClipMessage {
  kind: 'playgroundClip';
  name: string;
  animation?: W3dAnimation;
  skeleton?: SceneSkeleton;
}

export interface TerrainPatchMessage extends TerrainRectValues {
  kind: 'terrainPatch';
  blendRecords?: AddedBlendRecords;
  cliffRecords?: MapCliffRecord[];
  sequence?: number;
}

export interface TerrainAppliedMessage {
  kind: 'terrainApplied';
  id: number;
  error?: string;
}

export interface EditAppliedMessage {
  kind: 'editApplied';
  id: number;
  error?: string;
}

export interface MapCheckFactsMessage {
  kind: 'mapCheckFacts';
  facts: MapCheckFacts;
  limits: ObjectLimits;
}

export interface TerrainClassesMessage {
  kind: 'terrainClasses';
  textureClasses: MapTextureClass[];
}

export interface WaterMessage {
  kind: 'water';
  water: WaterView[];
  rivers: MapRiver[];
  waves: MapStandingWave[];
  views?: Pick<MapView, 'water' | 'rivers' | 'waves'>;
}

export interface WaterChoicesMessage {
  kind: 'waterChoices';
  choices: WaterChoices;
}

export interface ScriptInfoMessage extends ScriptInfo {
  kind: 'scriptInfo';
}

export interface MapStringsMessage {
  kind: 'mapStrings';
  key: string;
  name: string | undefined;
  description: string | undefined;
  hasFile: boolean;
  previewName: string;
}

export interface MapNotice {
  kind: 'notice' | 'error';
  message: string;
}

export type MapToPage =
  | TextureOverrideMessage
  | MapMessage
  | MapNotice
  | TerrainPatchMessage
  | TerrainAppliedMessage
  | EditAppliedMessage
  | TerrainTextureMessage
  | TerrainAssetMessage
  | TextureThumbnailMessage
  | WaterSettingsMessage
  | ObjectModelMessage
  | { kind: 'forgetObjectTextures'; forThumbnail?: boolean }
  | RoadStylesMessage
  | PlaygroundObjectMessage
  | PlaygroundAbilitiesMessage
  | PlaygroundCompositionMessage
  | PlaygroundEffectsMessage
  | PlaygroundModelMessage
  | { kind: 'forgetPlaygroundTextures' }
  | { kind: 'forgetPlayground' }
  | { kind: 'openPlayground'; request: PlaygroundRequest }
  | PlaygroundClipMessage
  | { kind: 'playgroundColours'; colours: PlayerColour[] }
  | { kind: 'popped' }
  | { kind: 'toggleLayout'; target: LayoutTarget }
  | MapCheckFactsMessage
  | { kind: 'critters'; critters: CritterTemplate[] }
  | MapStringsMessage
  | ScriptInfoMessage
  | { kind: 'scriptChoices'; choices: ScriptChoices }
  | { kind: 'openScripts'; search: boolean; test?: boolean }
  | { kind: 'showScript'; path: number[] }
  | TerrainClassesMessage
  | TextureClassWidthMessage
  | TerrainTypeTextureMessage
  | WaterMessage
  | WaterChoicesMessage
  | { kind: 'terrainTypes'; names: string[] }
  | { kind: 'terrainImages'; files: TerrainImageFile[] }
  | { kind: 'importTargets'; targets: ImportTargetView[]; takenTextures: string[] }
  | { kind: 'terrainImport'; names: string[]; message: string; isError?: boolean }
  | { kind: 'roadTypes'; names: string[] }
  | { kind: 'clipboardText'; text: string }
  | { kind: 'brushes'; brushes: MapBrush[] }
  | { kind: 'catalogue'; catalogue?: MergedCatalogue; user: UserCatalogue; note?: string }
  | { kind: 'palettes'; palettes: MapPalette[] }
  | { kind: 'templateSortings'; sortings: Record<string, string> }
  | { kind: 'emptyMap' }
  | CreateStateMessage
  | { kind: 'createMapCache'; addToMapCache: boolean }
  | CreateGeneratorMessage
  | { kind: 'createPresets'; presets: GeneratorPresetList; selected?: string }
  | CreateDoneMessage
  | { kind: 'createSketchImage'; name: string; bytes: Uint8Array }
  | SoundReply;

export type FromMapPage =
  | { kind: 'ready' }
  | { kind: 'edit'; edit: MapEdit; id?: number }
  | { kind: 'openScriptText'; path: number[] }
  | {
      kind: 'terrainPatch';
      id: number;
      patch: TerrainPatch;
      label?: string;
      edits?: MapEdit[];
      sequence?: number;
    }
  | { kind: 'copyToWorkspace' }
  | { kind: 'newMap' }
  | { kind: 'keepSettings'; settings: Record<string, unknown> }
  | { kind: 'popOut' }
  | { kind: 'writeClipboard'; text: string }
  | { kind: 'readClipboard' }
  | { kind: 'loadTerrainTextures' }
  | { kind: 'listTerrainTypes' }
  | { kind: 'addTextureClass'; name: string }
  | { kind: 'prepareTerrainTypes'; widths: string[]; textures: string[] }
  | { kind: 'pickTerrainImages' }
  | { kind: 'listImportTargets' }
  | { kind: 'importTerrainTextures'; textures: ImportedTerrainTexture[]; target: ImportTargetChoice }
  | { kind: 'editTerrainTexture'; name: string }
  | { kind: 'newTerrainTexture' }
  | { kind: 'loadTerrainAssets'; names: string[] }
  | { kind: 'loadWaterChoices' }
  | { kind: 'loadTextureThumbnails'; names: string[] }
  | { kind: 'loadObjectModels'; templates: string[]; forThumbnail?: boolean }
  | { kind: 'loadRoads'; names: string[] }
  | { kind: 'listRoadTypes' }
  | { kind: 'loadCritters'; templates: string[] }
  | { kind: 'loadPlaygroundObject'; template: string }
  | { kind: 'composePlayground'; template: string; conditions: string[]; shared?: string[] }
  | { kind: 'loadPlaygroundModel'; name: string; textures?: TextureLayers }
  | { kind: 'loadPlaygroundClip'; name: string }
  | { kind: 'loadPlaygroundColours' }
  | { kind: 'loadPlaygroundEffects'; effects: { name: string; list: boolean }[] }
  | { kind: 'saveBrushes'; brushes: MapBrush[] }
  | { kind: 'importBrushes' }
  | { kind: 'exportBrushes'; names: string[] }
  | { kind: 'loadCatalogue' }
  | { kind: 'saveUserCatalogue'; catalogue: UserCatalogue }
  | { kind: 'importUserCatalogue' }
  | { kind: 'exportUserCatalogue' }
  | { kind: 'loadCheckFacts'; templates: string[] }
  | { kind: 'savePalettes'; palettes: MapPalette[] }
  | { kind: 'importPalettes' }
  | { kind: 'exportPalettes'; names: string[] }
  | { kind: 'loadTemplateSortings' }
  | { kind: 'loadScriptChoices' }
  | { kind: 'addMapString'; label: string; text: string }
  | { kind: 'saveMapStrings'; name: string; description: string }
  | { kind: 'savePreview' }
  | { kind: 'createSetup'; setup: BaseSetup }
  | { kind: 'createGeneration'; isOn: boolean }
  | { kind: 'createGenerate'; settings: PanelSettings }
  | { kind: 'createPresetSave'; settings: PanelSettings }
  | { kind: 'createPresetDelete'; name: string }
  | { kind: 'createSketch'; sketch?: LayoutSketch }
  | { kind: 'createSketchImport' }
  | { kind: 'createSketchExport'; sketch: LayoutSketch; width: number; height: number }
  | { kind: 'saveMapTo' }
  | { kind: 'createMapCache'; addToMapCache: boolean }
  | PlaySoundRequest;

export type DictOwner = Extract<MapEdit, { kind: 'dict' }>['owner'];

export type { LayoutTarget };
