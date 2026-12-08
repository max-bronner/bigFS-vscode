import { readStrings } from '../../core/readStrings';
import { FOLDER_FILES } from './protocol';

export const URI_DRAG_TYPES = ['text/uri-list', 'resourceurls', 'codefiles'];

export interface DroppedUris {
  uris: string[];
  paths: string[];
}

const parseStrings = (json: string): string[] => {
  try {
    return readStrings(JSON.parse(json));
  } catch {
    return [];
  }
};

export const readDroppedUris = (dataTransfer: Pick<DataTransfer, 'types' | 'getData'>): DroppedUris => {
  const types = new Set([...dataTransfer.types].map((type) => type.toLowerCase()));
  const read = (type: string) => (types.has(type) ? dataTransfer.getData(type) : '');
  const uris = new Set([
    ...parseStrings(read('resourceurls')),
    ...read('text/uri-list')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#')),
  ]);

  return {
    uris: [...uris].slice(0, FOLDER_FILES),
    paths: [...new Set(parseStrings(read('codefiles')))].slice(0, FOLDER_FILES),
  };
};
