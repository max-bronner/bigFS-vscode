import type { RgbaImage } from '../../formats/texture/textureTools';
import type { TextureModel } from '../../formats/w3d/textureModelIndex';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import type { NormalMapTarget } from '../../game/normalMaps/resolveNormalMapTarget';

export interface NormalMapOpenMessage {
  kind: 'open';
  mode: 'create' | 'edit';
  name: string;
  source: RgbaImage;
  diffuse?: RgbaImage;
  diffuseName?: string;
  target: NormalMapTarget;
  model?: string;
}

export interface NormalMapModelMessage {
  kind: 'model';
  file: string;
  scene: ModelScene;
  stem: string;
  isDrawn: boolean;
  target?: NormalMapTarget;
}

export type ToNormalMapPage =
  | NormalMapOpenMessage
  | { kind: 'saved'; message: string; isWritten: boolean }
  | { kind: 'models'; models: TextureModel[]; progress?: { done: number; total: number } }
  | NormalMapModelMessage
  | { kind: 'modelError'; file: string; message: string };

export type FromNormalMapPage =
  | { kind: 'ready' }
  | { kind: 'preview'; image?: RgbaImage }
  | { kind: 'save'; image: RgbaImage }
  | { kind: 'showModel'; file: string };
