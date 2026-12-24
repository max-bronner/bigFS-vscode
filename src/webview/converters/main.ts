import { assignConverterFiles } from '../../core/assignConverterFiles';
import { describeError } from '../../core/errors';
import { formatCount } from '../../core/messages';
import { element } from '../shared/element';
import { getVsCodeApi } from '../shared/vscodeApi';
import { createDropSender } from './createDropSender';
import type { ConverterKind, DropResult, FromConvertersPage, ListedFile, ToConvertersPage } from './protocol';
import { readDroppedFiles } from './readDroppedFiles';
import { readDroppedUris, URI_DRAG_TYPES } from './readDroppedUris';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromConvertersPage>();

interface Card {
  files: ListedFile[];
  render(): void;
  note: HTMLElement;
  section: HTMLElement;
  showCopying(text?: string): void;
}

interface QueuedCopy {
  converter: ConverterKind;
  file: File;
  dropKey: string;
  isStopped: boolean;
}

const cards = new Map<ConverterKind, Card>();
const sender = createDropSender((message) => vscode.postMessage(message));
const queue: QueuedCopy[] = [];
let copying: QueuedCopy | undefined;
const pageNote = element('p', undefined, 'note');

const copyQueued = async (): Promise<void> => {
  if (copying) {
    return;
  }
  while ((copying = queue.shift())) {
    const { converter, file, dropKey } = copying;
    const card = cards.get(converter)!;
    const current = copying;
    const describe = (fraction: number) => {
      const waiting = queue.filter((each) => each.converter === converter).length;

      const percent = Math.floor(fraction * 100);

      card.showCopying(
        waiting
          ? l10n.t('Copying {0}: {1}% · {2} more waiting', file.name, percent, waiting)
          : l10n.t('Copying {0}: {1}%', file.name, percent),
      );
    };

    describe(0);
    try {
      const uri = await sender.send(converter, file, () => current.isStopped, describe);

      if (uri !== undefined) {
        card.files = [...card.files, { uri, name: file.name, dropKey }];
        card.render();
      }
    } catch (error) {
      card.note.textContent = l10n.t('Could not copy {0}: {1}', file.name, describeError(error));
    }
    if (!queue.some((each) => each.converter === converter)) {
      card.showCopying();
    }
  }
};

const stopCopying = (converter: ConverterKind) => {
  for (let at = queue.length - 1; at >= 0; at--) {
    if (queue[at].converter === converter) {
      queue.splice(at, 1);
    }
  }
  if (copying?.converter === converter) {
    copying.isStopped = true;
  }
};

const listNames = (names: readonly string[]) =>
  names.length > 5 ? l10n.t('{0} and {1} more', names.slice(0, 5).join(', '), names.length - 5) : names.join(', ');

const showDropNote = (
  converter: ConverterKind | undefined,
  { skipped, duplicates, isCut, refused }: Pick<DropResult, 'skipped' | 'duplicates' | 'isCut' | 'refused'>,
) => {
  const note = converter ? cards.get(converter)!.note : pageNote;

  pageNote.textContent = '';
  note.textContent = [
    ...(skipped.length
      ? [
          converter
            ? l10n.t('Skipped, not taken here: {0}', listNames(skipped))
            : l10n.t('Skipped, taken by no single converter: {0}', listNames(skipped)),
        ]
      : []),
    ...(duplicates ? [l10n.t('Already listed: {0}', formatCount(duplicates, l10n.t('file'), l10n.t('files')))] : []),
    ...(isCut ? [l10n.t('The folder search stopped at its limit of files or levels, so some files were left out')] : []),
    ...(refused.length ? [l10n.t('Not a file on disk or in an archive: {0}', listNames(refused))] : []),
  ].join(' · ');
};

const addToCard = (card: Card, files: readonly ListedFile[]) => {
  const listed = new Set(card.files.map(({ uri }) => uri));

  card.files = [...card.files, ...files.filter(({ uri }) => !listed.has(uri) && listed.add(uri))];
  card.render();
};

const addDropped = async (dataTransfer: DataTransfer, converter?: ConverterKind): Promise<void> => {
  const { files, isCut } = await readDroppedFiles(dataTransfer);
  const getDropKeys = (kind: ConverterKind) => [
    ...(cards.get(kind)?.files.flatMap(({ dropKey }) => (dropKey === undefined ? [] : [dropKey])) ?? []),
    ...[...queue, ...(copying ? [copying] : [])].filter((each) => each.converter === kind).map(({ dropKey }) => dropKey),
  ];
  const { added, skipped, duplicates } = assignConverterFiles(
    files.map(({ file, folder }) => {
      const dropKey = `${file.name}:${file.size}:${file.lastModified}`;

      return { file: { file, dropKey }, name: file.name, key: dropKey, folder };
    }),
    {
      image: getDropKeys('image'),
      upscale: getDropKeys('upscale'),
      cursor: getDropKeys('cursor'),
      video: getDropKeys('video'),
      strings: getDropKeys('strings'),
      model: getDropKeys('model'),
    },
    converter,
  );
  showDropNote(converter, { skipped, duplicates, isCut, refused: [] });
  for (const [kind, taken] of added) {
    queue.push(...taken.map((each) => ({ converter: kind, ...each, isStopped: false })));
  }
  await copyQueued();
};

const getFolderPath = (uri: string): string => {
  const path = decodeURIComponent(uri.replace(/^[a-z-]+:(\/\/[^/]*)?/i, ''));
  const folder = path.slice(0, path.lastIndexOf('/'));

  return uri.startsWith('file:') ? folder.replace(/^\/(?=[a-z]:)/i, '').replace(/\//g, '\\') : folder;
};

const createCard = (converter: ConverterKind, title: string, about: string): HTMLElement => {
  const section = element('section', undefined, 'card');
  const box = element('div', undefined, 'files-box');
  const list = element('ul', undefined, 'files');
  const empty = element(
    'p',
    l10n.t("Drop files or folders here. From VS Code's Explorer or the archive tree, hold Shift while dropping."),
    'empty',
  );
  const removeAll = element('button', l10n.t('Remove all'), 'link');
  const addFiles = element('button', l10n.t('Add files…'), 'secondary');
  const convert = element('button', l10n.t('Convert…'));
  const actions = element('div', undefined, 'actions');
  const note = element('p', undefined, 'note');
  const copyingLine = element('p', undefined, 'copying');
  const copyingText = element('span');
  const stop = element('button', l10n.t('Stop'), 'link');
  const discard = (removed: readonly ListedFile[]) => {
    const uris = removed.filter(({ dropKey }) => dropKey !== undefined).map(({ uri }) => uri);

    if (uris.length) {
      vscode.postMessage({ kind: 'discard', uris });
    }
  };
  const card: Card = {
    files: [],
    note,
    section,
    showCopying: (text) => {
      copyingLine.hidden = text === undefined;
      copyingText.textContent = text ?? '';
    },
    render: () => {
      list.replaceChildren(
        ...card.files.map((file) => {
          const row = element('li');
          const remove = element('button', '×', 'remove');
          const isDroppedCopy = file.dropKey !== undefined;
          const folder = isDroppedCopy ? l10n.t('dropped copy') : getFolderPath(file.uri);

          remove.title = l10n.t('Remove {0}', file.name);
          remove.onclick = () => {
            card.files = card.files.filter((each) => each.uri !== file.uri);
            discard([file]);
            note.textContent = '';
            card.render();
          };
          row.title = isDroppedCopy
            ? l10n.t('{0}: a temporary copy of the dropped file, deleted when removed here. The original is not touched.', file.name)
            : `${folder}${folder.includes('\\') ? '\\' : '/'}${file.name}`;
          row.append(element('span', file.name, 'name'), element('span', folder, 'folder'), remove);
          return row;
        }),
      );
      box.classList.toggle('empty', card.files.length === 0);
      list.hidden = removeAll.hidden = card.files.length === 0;
      empty.hidden = card.files.length > 0;
      convert.disabled = card.files.length === 0;
      convert.textContent = card.files.length > 1 ? l10n.t('Convert {0} files…', card.files.length) : l10n.t('Convert…');
      vscode.postMessage({ kind: 'listed', converter, uris: card.files.map(({ uri }) => uri) });
    },
  };

  removeAll.onclick = () => {
    discard(card.files);
    card.files = [];
    note.textContent = '';
    card.render();
  };
  addFiles.onclick = () => vscode.postMessage({ kind: 'pick', converter });
  convert.onclick = () =>
    vscode.postMessage({ kind: 'convert', converter, uris: card.files.map(({ uri }) => uri) });
  stop.onclick = () => stopCopying(converter);
  copyingLine.append(copyingText, stop);
  copyingLine.hidden = true;
  section.dataset.converter = converter;
  box.append(empty, list);
  actions.append(addFiles, convert);
  section.append(element('h3', title), element('p', about, 'about'), box, removeAll, actions, copyingLine, note);
  cards.set(converter, card);
  card.render();
  return section;
};

document.body.append(
  createCard(
    'image',
    l10n.t('Image to game texture'),
    l10n.t('PNG, JPEG, BMP, GIF, WebP, TGA or DDS to the TGA or DDS the game reads.'),
  ),
  createCard(
    'upscale',
    l10n.t('Upscale textures'),
    l10n.t('TGA, DDS or PNG textures to two or four times their size: Lanczos3 or xBRZ, sharpened if you like.'),
  ),
  createCard('cursor', l10n.t('Cursor'), l10n.t('PNG images to .cur cursors, with the pixel that points.')),
  createCard('video', l10n.t('Movie to VP6'), l10n.t('Videos or numbered frames to the VP6 movie the game plays.')),
  createCard('strings', l10n.t('String table'), l10n.t('A .str to .csf, or a .csf to .str.')),
  createCard('model', l10n.t('Model to W3D'), l10n.t('A Blender file, glTF, FBX, OBJ or Collada model to a W3D model, its animations and textures.')),
  pageNote,
);

const findConverter = (target: EventTarget | null): ConverterKind | undefined => {
  const section = target instanceof Element ? target.closest<HTMLElement>('.card') : null;

  return section?.dataset.converter as ConverterKind | undefined;
};

const markDropTarget = (converter: ConverterKind | undefined | false) => {
  document.body.classList.toggle('dropping', converter !== false);
  for (const [kind, card] of cards) {
    card.section.classList.toggle('drop-target', kind === converter);
  }
};

const isFileDrag = (event: DragEvent) =>
  [...(event.dataTransfer?.types ?? [])].some((type) => type === 'Files' || URI_DRAG_TYPES.includes(type.toLowerCase()));

for (const type of ['dragenter', 'dragover'] as const) {
  document.addEventListener(
    type,
    (event) => {
      if (!isFileDrag(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = 'copy';
      markDropTarget(findConverter(event.target));
    },
    true,
  );
}
document.addEventListener(
  'dragleave',
  (event) => {
    if (event.relatedTarget === null) {
      markDropTarget(false);
    }
  },
  true,
);
document.addEventListener(
  'drop',
  (event) => {
    if (!isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    markDropTarget(false);

    const converter = findConverter(event.target);
    const { uris, paths } = readDroppedUris(event.dataTransfer!);

    if (uris.length || paths.length) {
      vscode.postMessage({ kind: 'dropUris', converter, uris, paths });
    } else {
      void addDropped(event.dataTransfer!, converter);
    }
  },
  true,
);

window.addEventListener('message', ({ data }: MessageEvent<ToConvertersPage>) => {
  if (data.kind === 'dropResult') {
    for (const { converter, files } of data.added) {
      const card = cards.get(converter);

      if (card) {
        addToCard(card, files);
      }
    }
    showDropNote(data.converter, data);
    return;
  }
  if (data.kind !== 'add') {
    sender.receive(data);
    return;
  }

  const card = cards.get(data.converter);

  if (!card) {
    return;
  }

  addToCard(card, data.files);
  card.note.textContent = data.skipped.length ? l10n.t('Skipped, not taken here: {0}', listNames(data.skipped)) : '';
});
