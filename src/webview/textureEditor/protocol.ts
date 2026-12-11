import type { RgbaImage } from '../../formats/texture/textureTools';

export interface ReferenceTexture {
  name: string;
  image: RgbaImage;
}

export type ToTextureEditorPage =
  | { kind: 'open'; name: string; format: string; image: RgbaImage; references: ReferenceTexture[] }
  | { kind: 'reference'; reference: ReferenceTexture }
  | { kind: 'saved'; name: string; format: string }
  | { kind: 'error'; message: string };

export type FromTextureEditorPage =
  | { kind: 'ready' }
  | { kind: 'edited'; image: RgbaImage; isDirty: boolean }
  | { kind: 'save' }
  | { kind: 'saveAs' }
  | { kind: 'addReference' };
