import type { RgbaImage } from '../../formats/texture/textureTools';
import type { TextureOperation } from '../../game/textureEditing/runTextureOperation';

export interface TextureTool {
  readonly id: string;
  readonly title: string;
  readonly element: HTMLElement;
  getOperation(): TextureOperation | undefined;
  reset(): void;
  setImage(image: RgbaImage): void;
}

export interface ToolHost {
  onChange(): void;
  applyNow(operation: TextureOperation): void;
}
