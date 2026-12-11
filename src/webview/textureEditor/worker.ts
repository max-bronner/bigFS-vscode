import type { RgbaImage } from '../../formats/texture/textureTools';
import { runTextureOperation } from '../../game/textureEditing/runTextureOperation';
import type { OperationRequest } from './createOperationRunner';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<OperationRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = ({ data }) => {
  try {
    const image: RgbaImage = runTextureOperation(data.image, data.operation);

    scope.postMessage({ id: data.id, image }, [image.pixels.buffer]);
  } catch (error) {
    scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) }, []);
  }
};
