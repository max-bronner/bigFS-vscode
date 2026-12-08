import type { ConverterKind } from '../../core/converterFileTypes';

export type { ConverterKind };

export const FOLDER_DEPTH = 8;
export const FOLDER_FILES = 5000;

export const DROP_CHUNK_BYTES = 4 * 1024 * 1024;

export interface ListedFile {
  uri: string;
  name: string;
  dropKey?: string;
}

export type FromConvertersPage =
  | { kind: 'pick'; converter: ConverterKind }
  | { kind: 'listed'; converter: ConverterKind; uris: string[] }
  | { kind: 'convert'; converter: ConverterKind; uris: string[] }
  | { kind: 'dropBegin'; id: number; converter: ConverterKind; name: string; size: number }
  | { kind: 'dropChunk'; id: number; offset: number; bytes: Uint8Array }
  | { kind: 'dropEnd'; id: number }
  | { kind: 'dropCancel'; id: number }
  | { kind: 'discard'; uris: string[] }
  | { kind: 'dropUris'; converter?: ConverterKind; uris: string[]; paths: string[] };

export interface AddedFiles {
  kind: 'add';
  converter: ConverterKind;
  files: ListedFile[];
  skipped: string[];
}

export interface DropResult {
  kind: 'dropResult';
  converter?: ConverterKind;
  added: { converter: ConverterKind; files: ListedFile[] }[];
  skipped: string[];
  duplicates: number;
  isCut: boolean;
  refused: string[];
}

export type ToConvertersPage =
  | AddedFiles
  | DropResult
  | { kind: 'dropAck'; id: number; received: number }
  | { kind: 'dropDone'; id: number; uri: string }
  | { kind: 'dropError'; id: number; message: string };
