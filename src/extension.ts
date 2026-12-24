import './platform/hostL10n';
import type { ExtensionContext } from 'vscode';
import { createServices } from './services/createServices';
import type { Services } from './services/createServices';
import { registerPreview } from './features/preview';
import { registerBulkEdit } from './features/bulkEdit';
import { registerObjects } from './features/objects';
import { registerParticles } from './features/particles';
import { registerFxEditor } from './features/fxEditor';
import { registerAudio } from './features/audio';
import { registerBalanceSheet } from './features/balanceSheet';
import { registerArmorTable } from './features/armorTable';
import { registerCommandSet } from './features/commandSet';
import { registerObjectGraph } from './features/objectGraph';
import { registerIniLanguage } from './features/iniLanguage';
import { registerMap } from './features/map';
import { registerScripts } from './features/scripts';
import { registerCah } from './features/cah';
import { registerApt } from './features/apt';
import { registerStrings } from './features/strings';
import { registerTranslations } from './features/translations';
import { registerWnd } from './features/wnd';
import { registerCursors } from './features/cursors';
import { registerTextures } from './features/textures';
import { registerTextureEditor } from './features/textureEditor';
import { registerW3d } from './features/w3d';
import { registerModelBridge } from './features/modelBridge';
import { registerImageBridge } from './features/imageBridge';
import { registerNormalMaps } from './features/normalMaps';
import { registerVideo } from './features/video';
import { registerInstalls } from './features/installs';
import { registerMods } from './features/mods';
import { registerArchiveSearch } from './features/archiveSearch';
import { registerConverters } from './features/converters';
import { registerUpscale } from './features/upscale';
import { registerFileFinder } from './features/fileFinder';
import { registerExplorer } from './features/explorer';
import { registerAssetCatalogue } from './features/assetCatalogue';
import { registerAgentTools } from './features/agentTools';
import { registerAgentKit } from './features/agentKit';

const FEATURES: ((context: ExtensionContext, services: Services) => void)[] = [
  registerPreview,
  registerBulkEdit,
  registerObjects,
  registerParticles,
  registerFxEditor,
  registerAudio,
  registerBalanceSheet,
  registerArmorTable,
  registerCommandSet,
  registerObjectGraph,
  registerIniLanguage,
  registerMap,
  registerScripts,
  registerCah,
  registerApt,
  registerStrings,
  registerTranslations,
  registerWnd,
  registerTextures,
  registerTextureEditor,
  registerCursors,
  registerW3d,
  registerModelBridge,
  registerImageBridge,
  registerNormalMaps,
  registerVideo,
  registerInstalls,
  registerMods,
  registerAssetCatalogue,
  registerArchiveSearch,
  registerConverters,
  registerUpscale,
  registerFileFinder,
  registerExplorer,
  registerAgentTools,
  registerAgentKit,
];

export function activate(context: ExtensionContext): void {
  const services = createServices(context);

  for (const register of FEATURES) {
    register(context, services);
  }
}

export function deactivate() {}
