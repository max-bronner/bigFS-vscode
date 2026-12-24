import { createByteReader } from '../../core/byteReader';
import { decodeWindows1252 } from '../../core/windows1252';
import { listAllChunks, type MapFile } from './mapFile';

const createChunkReader = (body: Uint8Array, start: number, end: number) => createByteReader(body, true, { start, end });

export const listScriptLibraries = (map: MapFile): string[][] =>
  listAllChunks(map.chunks)
    .filter((chunk) => chunk.name === 'LibraryMaps')
    .map((chunk) => {
      const data = createChunkReader(map.body, chunk.start, chunk.end);
      const paths: string[] = [];

      for (let count = data.u32(); count > 0; count--) {
        paths.push(decodeWindows1252(data.bytes(data.u16())));
      }
      return paths;
    });

const CAMERA_TAIL = 6 * 4;

export const listNamedCameras = (map: MapFile): string[] =>
  listAllChunks(map.chunks)
    .filter((chunk) => chunk.name === 'NamedCameras' && chunk.version === 2)
    .flatMap((chunk) => {
      const data = createChunkReader(map.body, chunk.start, chunk.end);
      const names: string[] = [];

      for (let count = data.u32(); count > 0; count--) {
        data.bytes(3 * 4);
        names.push(decodeWindows1252(data.bytes(data.u16())));
        data.bytes(CAMERA_TAIL);
      }
      return names;
    });
