import { createBlenderHost, findBlender } from './findBlender';
import type { BlenderHost, BlenderSource } from './findBlender';

export interface FoundModelProgram {
  id: 'blender';
  name: string;
  version?: string;
  path: string;
  source: BlenderSource;
}

export const readBlenderVersion = (file: string): string | undefined =>
  /blender[ _-]?(\d+(?:\.\d+)+)/i.exec(file.split(/[\\/]/).slice(-2)[0] ?? '')?.[1];

export const findModelPrograms = async (blenderPath: string, host: BlenderHost = createBlenderHost()): Promise<FoundModelProgram[]> => {
  const blender = await findBlender(blenderPath, host);

  return blender ? [{ id: 'blender', name: 'Blender', version: readBlenderVersion(blender.path), ...blender }] : [];
};
