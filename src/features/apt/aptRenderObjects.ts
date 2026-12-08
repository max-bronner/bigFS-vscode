import type { ToolBox } from '../../core/toolRegistry';
import { describeError } from '../../core/errors';
import { toRenderObjectFile } from '../../formats/apt/aptView3d';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import { decodePng } from '../../node/png';
import type { LoadFile } from '../../formats/w3d/w3dSceneDraws';
import type { ToPage } from '../../webview/apt/protocol';
import { l10n } from '../../core/l10n';

type RenderObjectAnswer = Omit<Extract<ToPage, { kind: 'renderObject' }>, 'kind'>;

export const resolveRenderObject = async (
  name: string,
  loadFile: LoadFile,
  tools: ToolBox,
): Promise<RenderObjectAnswer> => {
  const file = toRenderObjectFile(name);

  if (!file) {
    return { name, error: l10n.t('not a model name') };
  }
  try {
    const read = await loadFile(file);

    if (!read) {
      return { name, error: l10n.t('{0} is not in the game', file) };
    }

    const unwrap: LoadFile = async (fileName) => {
      const bytes = await loadFile(fileName);

      return bytes && (isEarWrapped(bytes) ? decompressEar(bytes) : bytes);
    };

    return {
      name,
      scene: await buildW3dScene(
        isEarWrapped(read) ? decompressEar(read) : read,
        unwrap,
        tools,
        decodePng,
      ),
    };
  } catch (error) {
    return { name, error: describeError(error) };
  }
};
