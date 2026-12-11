import { l10n } from '../../core/l10n';
import { describeError } from '../../core/errors';
import type { ToolBox } from '../../core/toolRegistry';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { decodeDdsTool, decodeTgaTool } from '../../formats/texture/textureTools';
import { parseW3dAnimations } from '../../formats/w3d/w3dAnimation';
import { findAnimationCarrier, sortClipsBySkeleton } from '../../formats/w3d/w3dModelFinder';
import type { SkeletonClips } from '../../formats/w3d/w3dModelFinder';
import { buildW3dScene, loadSkeleton } from '../../formats/w3d/w3dScene';
import type { SceneSkeleton } from '../../formats/w3d/w3dScene';
import type { DecodePng } from '../../formats/w3d/w3dSceneDraws';
import type { CompareSideContent, ToComparePage } from '../../webview/preview/protocol';

export interface CompareSideFiles {
  read(fileName: string): Promise<Uint8Array | undefined>;
  findModelNames(matches: (lowerName: string) => boolean): Promise<string[]>;
  findModelForAnimation?(animationFile: string): Promise<string | undefined>;
}

export interface CompareDecoders {
  tools: ToolBox;
  decodePng: DecodePng;
}

const getExtension = (fileName: string): string => fileName.slice(fileName.lastIndexOf('.')).toLowerCase();

export const buildCompareSide = async (
  fileName: string,
  read: Uint8Array,
  files: CompareSideFiles,
  { tools, decodePng }: CompareDecoders,
): Promise<CompareSideContent> => {
  try {
    const bytes = isEarWrapped(read) ? decompressEar(read) : read;

    switch (getExtension(fileName)) {
      case '.tga':
        return { kind: 'texture', ...(await tools.use(decodeTgaTool)(bytes)) };
      case '.dds':
        return { kind: 'texture', ...(await tools.use(decodeDdsTool)(bytes)) };
      case '.w3d': {
        const loadFile = (name: string) => files.read(name);
        const scene = await buildW3dScene(bytes, loadFile, tools, decodePng);

        if (scene.meshes.length || !scene.animation || !scene.skeleton) {
          return { kind: 'model', ...scene };
        }

        const fromIni = await files.findModelForAnimation?.(fileName.toLowerCase());
        const carrier = await findAnimationCarrier(
          scene.skeleton.name,
          fromIni && `${fromIni.replace(/\.w3d$/i, '')}.w3d`,
          () => files.findModelNames((name) => name.endsWith('.w3d')),
          loadFile,
          tools,
        );

        return {
          kind: 'model',
          ...(carrier.scene ?? scene),
          animation: scene.animation,
          animationSkeleton: scene.skeleton,
          shownOn: carrier.scene && carrier.name,
        };
      }
      default:
        return { kind: 'error', message: l10n.t('No compare view for {0} files', getExtension(fileName)) };
    }
  } catch (error) {
    return { kind: 'error', message: describeError(error) };
  }
};

export const listCompareAnimations = async (
  skeleton: SceneSkeleton,
  files: CompareSideFiles,
  tools: ToolBox,
): Promise<SkeletonClips> => {
  const name = skeleton.name.toLowerCase();
  const prefix = `${name.replace(/_skl$/, '')}_`;
  const names = await files.findModelNames(
    (each) => each.startsWith(prefix) && each !== `${name}.w3d`,
  );

  return sortClipsBySkeleton(skeleton, names, (fileName) => files.read(fileName), tools);
};

export const readCompareAnimation = async (
  side: Extract<ToComparePage, { kind: 'animation' }>['side'],
  file: string,
  files: CompareSideFiles,
  tools: ToolBox,
): Promise<ToComparePage> => {
  try {
    const bytes = await files.read(file);
    const [animation] = bytes ? parseW3dAnimations(isEarWrapped(bytes) ? decompressEar(bytes) : bytes) : [];

    if (!animation) {
      return {
        kind: 'animationError',
        side,
        file,
        message: bytes ? l10n.t('{0} holds no animation', file) : l10n.t('{0} is not in this side\'s load order', file),
      };
    }
    return {
      kind: 'animation',
      side,
      file,
      animation,
      skeleton: await loadSkeleton(animation.hierarchyName, (name) => files.read(name), tools),
    };
  } catch (error) {
    return { kind: 'animationError', side, file, message: describeError(error) };
  }
};
