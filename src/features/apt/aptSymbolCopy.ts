import type * as vscode from 'vscode';
import { collectCharacters, listInstances } from '../../formats/apt/aptClip';
import type { ClipSource } from '../../formats/apt/aptClip';
import { parseAptMovie } from '../../formats/apt/aptMovie';
import type { AptMovie } from '../../formats/apt/aptMovie';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import { pasteClip } from '../../formats/apt/writer/pasteClip';
import { l10n } from '../../core/l10n';
import type { FromPage } from '../../webview/apt/protocol';
import type { AptDocument } from './aptDocument';
import { applyEdit } from './aptDocumentEdits';
import type { RecordChange } from './aptDocumentEdits';
import { toMovieKey } from './aptLibrary';
import type { AptLibrary } from './aptLibrary';

export interface AptSymbolCopiesHost {
  library: AptLibrary;
  findDocument(key: string): AptDocument | undefined;
  load(uri: vscode.Uri): Promise<AptDocument>;
  record: RecordChange;
}

export type SymbolCopyRequest = Omit<Extract<FromPage, { kind: 'copySymbol' }>, 'kind'>;

export interface SymbolCopied {
  character?: number;
  depths?: number[];
  notes: string[];
}

export interface AptSymbolCopies {
  copy(document: AptDocument, request: SymbolCopyRequest): Promise<SymbolCopied>;
}

const readMovie = (document: AptDocument): AptMovie => parseAptMovie(document.image.bytes, document.constFile.movieOffset);

const snapshotOf = (document: AptDocument): ClipSource => {
  const { apt, constBytes } = document.snapshot();

  return { name: document.name, apt, constBytes };
};

const isSameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const createAptSymbolCopies = ({ library, findDocument, load, record }: AptSymbolCopiesHost): AptSymbolCopies => {
  const findImported = async (from: AptDocument, id: number): Promise<{ source: AptDocument; character: number } | undefined> => {
    const entry = readMovie(from).imports.find((each) => each.character === id);
    const location = entry && (await library.locate(entry.movie, from.uri));

    if (!entry || !location) {
      return undefined;
    }

    const source = toMovieKey(entry.movie) === toMovieKey(from.name) ? from : (findDocument(location.uri.toString()) ?? (await load(location.uri)));
    const exported = readMovie(source).exports.find((each) => isSameName(each.name, entry.name));

    return exported && { source, character: exported.character };
  };

  const copyWithParts = async (
    target: AptDocument,
    source: AptDocument,
    id: number,
    notes: string[],
    done: Map<string, number>,
    copying: Set<string> = new Set(),
  ): Promise<number> => {
    const key = `${source.uri.toString()}#${id}`;
    const known = done.get(key);

    if (known !== undefined) {
      return known;
    }

    const movie = readMovie(source);
    const isOwn = source === target;
    const clip = await collectCharacters(snapshotOf(source), [id], (path) => source.readBeside(path), { followNames: !isOwn });
    const ids = new Map<number, number>();

    copying.add(key);
    for (const each of clip.characters) {
      const type = movie.characters[each]?.type;

      if (type === 'font' && isOwn) {
        ids.set(each, each);
      } else if (type === 'placeholder') {
        const imported = await findImported(source, each);

        if (imported && !copying.has(`${imported.source.uri.toString()}#${imported.character}`)) {
          ids.set(each, await copyWithParts(target, imported.source, imported.character, notes, done, copying));
        } else if (!imported) {
          if (isOwn) {
            ids.set(each, each);
          }
          notes.push(l10n.t('An imported part could not be read, so it stays imported'));
        }
      }
    }
    copying.delete(key);

    const pasted = await pasteClip(
      {
        image: target.image,
        movieOffset: target.constFile.movieOffset,
        name: target.name,
        consts: target.constFile.items,
        read: (path) => target.readBeside(path),
        isSource: false,
      },
      clip,
      0,
      0,
      { ids, keepsExport: (character) => !isOwn && character !== id },
    );
    const copy = pasted.ids.get(id)!;

    pasted.files.forEach((bytes, path) => target.files.set(path, bytes));
    target.addConstItems(pasted.addedConsts);
    notes.push(...pasted.notes);
    done.set(key, copy);
    return copy;
  };

  const copyOne = async (document: AptDocument, id: number, mode: SymbolCopyRequest['mode'], notes: string[], done: Map<string, number>): Promise<number> => {
    const character = readMovie(document).characters[id];

    if (!character || character.type === 'movie') {
      throw new Error(l10n.t('No symbol #{0} to copy', id));
    }
    if (character.type === 'placeholder') {
      const imported = await findImported(document, id);

      if (!imported) {
        throw new Error(l10n.t('The movie this symbol is imported from could not be read'));
      }
      return copyWithParts(document, imported.source, imported.character, notes, done);
    }
    if (mode === 'parts') {
      return copyWithParts(document, document, id, notes, done);
    }
    return (await applyEdit(document, { kind: 'duplicateCharacter', id })).character!;
  };

  return {
    copy(document, { mode, character, items }) {
      return record(document, l10n.t('copy symbol'), async () => {
        const notes: string[] = [];
        const done = new Map<string, number>();

        if (!items) {
          return { character: await copyOne(document, character!, mode, notes, done), notes };
        }

        const { timeline, frame, depths, offset } = items;
        const characters: [number, number][] = [];

        for (const id of new Set(listInstances(snapshotOf(document), timeline, frame, depths).map((each) => each.character))) {
          characters.push([id, await copyOne(document, id, mode, notes, done)]);
        }

        const result = applyAptEdit(document.image, document.constFile.movieOffset, {
          kind: 'duplicateInstances',
          timeline,
          frame,
          depths,
          offset,
          characters,
        });

        return { depths: result.depths, notes };
      });
    },
  };
};
