import * as vscode from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { toUri, toUris } from '../../services/archives/commandTarget';
import { OUTPUT_FIELD, createReview } from '../../core/converterDialog';
import { CONVERTER_FILE_TYPES } from '../../core/converterFileTypes';
import type { ConverterValues } from '../../core/converterDialog';
import { describeError } from '../../core/errors';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { collectConverterFiles } from '../../platform/collectConverterFiles';
import { noteDroppedCopies } from '../../platform/noteDroppedCopies';
import { resolveOutputUris } from '../../platform/resolveOutputUris';
import { openConverterDialog } from '../../platform/webview/openConverterDialog';
import type { CommandTarget } from '../../services/archives/commandTarget';
import type { CursorFrame } from '../../formats/cursor/cursorFrame';
import { parseCursorFile } from '../../formats/cursor/parseCursorFile';
import { parseHotspot } from '../../formats/cursor/parseHotspot';
import { writeCur } from '../../formats/cursor/writeCur';
import { decodePng, encodePng } from '../../node/png';
import { registerCommand } from '../../platform/commands';
import { encodeCursorFramePng } from './cursorFramePng';

const getFileName = (uri: vscode.Uri) =>
  uri.path.slice(uri.path.lastIndexOf('/') + 1);

const getBaseName = (uri: vscode.Uri) =>
  getFileName(uri).replace(/\.[^.]+$/, '');

const resolveTargetUri = (target: CommandTarget): vscode.Uri | undefined =>
  toUri(target) ?? vscode.window.activeTextEditor?.document.uri;

const getStartFolder = () => vscode.workspace.workspaceFolders?.[0]?.uri;

const pickSaveUri = (name: string, extension: string, folder = getStartFolder()) =>
  vscode.window.showSaveDialog({
    defaultUri: folder ? vscode.Uri.joinPath(folder, name) : undefined,
    filters: { [extension.toUpperCase()]: [extension] },
  });

const pickFolder = async () => {
  const [folder] =
    (await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri: getStartFolder(),
      openLabel: vscode.l10n.t('Export Here'),
    })) ?? [];

  return folder;
};

const pickFrames = async (
  frames: CursorFrame[],
): Promise<CursorFrame[] | undefined> => {
  if (frames.length === 1) {
    return frames;
  }

  const choice = await vscode.window.showQuickPick(
    [
      { label: vscode.l10n.t('All {0} frames', frames.length), frames },
      ...frames.map((frame, index) => ({
        label: vscode.l10n.t('Frame {0}', index + 1),
        description: vscode.l10n.t('{0}×{1}, hotspot {2},{3}', frame.width, frame.height, frame.hotspotX, frame.hotspotY),
        frames: [frame],
        index,
      })),
    ],
    { placeHolder: vscode.l10n.t('Export') },
  );

  return choice?.frames;
};

const reportExport = (output: vscode.Uri, { hotspotX, hotspotY }: CursorFrame) =>
  void vscode.window.showInformationMessage(
    vscode.l10n.t('Exported {0}; the hotspot is {1},{2}, which a PNG cannot hold', getFileName(output), hotspotX, hotspotY),
  );

const exportFrameAsPng = async (archives: ArchiveModel, source: vscode.Uri, frameIndex: number) => {
  const { name, frame, png } = encodeCursorFramePng(
    await vscode.workspace.fs.readFile(source),
    getFileName(source),
    frameIndex,
  );
  const isBesideWritable = source.scheme === 'file' && !archives.isReadOnlyUri(source);
  const output = await pickSaveUri(
    name,
    'png',
    isBesideWritable ? vscode.Uri.joinPath(source, '..') : getStartFolder(),
  );

  if (output) {
    await vscode.workspace.fs.writeFile(output, png);
    reportExport(output, frame);
  }
};

const exportCursorAsPng = async (archives: ArchiveModel, target: CommandTarget, frameIndex?: unknown) => {
  const source = resolveTargetUri(target);

  if (!source) {
    return;
  }
  if (typeof frameIndex === 'number') {
    await exportFrameAsPng(archives, source, frameIndex);
    return;
  }

  const { frames } = parseCursorFile(
    await vscode.workspace.fs.readFile(source),
    {
      decodePng,
    },
  );
  const chosen = await pickFrames(frames);

  if (!chosen) {
    return;
  }

  const name = getBaseName(source);

  if (chosen.length === 1) {
    const output = await pickSaveUri(`${name}.png`, 'png');

    if (output) {
      await vscode.workspace.fs.writeFile(output, encodePng(chosen[0]));
      reportExport(output, chosen[0]);
    }

    return;
  }

  const folder = await pickFolder();

  if (!folder) {
    return;
  }

  const digits = String(chosen.length).length;

  await Promise.all(
    chosen.map((frame, index) =>
      vscode.workspace.fs.writeFile(
        vscode.Uri.joinPath(
          folder,
          `${name}_${String(index + 1).padStart(digits, '0')}.png`,
        ),
        encodePng(frame),
      ),
    ),
  );
  void vscode.window.showInformationMessage(
    vscode.l10n.t('Exported {0} PNGs to {1}', chosen.length, folder.fsPath),
  );
};

const convertPngsToCursors = async (
  extensionUri: vscode.Uri,
  archives: ArchiveModel,
  target: unknown,
  selection: unknown,
  values?: ConverterValues,
) => {
  const files = await collectConverterFiles(toUris(target, selection), {
    ...CONVERTER_FILE_TYPES.cursor,
    active: vscode.window.activeTextEditor?.document.uri,
  });

  if (!files) {
    return;
  }

  const images: { uri: vscode.Uri; image: RgbaImage }[] = [];
  const skipped = [...files.skipped];

  for (const uri of files.accepted) {
    try {
      images.push({ uri, image: decodePng(await vscode.workspace.fs.readFile(uri)) });
    } catch (error) {
      skipped.push(`${getFileName(uri)} (${describeError(error)})`);
    }
  }
  if (!images.length) {
    throw new Error(vscode.l10n.t('No PNG could be read: {0}', skipped.join('; ')));
  }

  const canWriteBeside = (uri: vscode.Uri) => uri.scheme === 'file' && !archives.isReadOnlyUri(uri);

  await openConverterDialog(
    extensionUri,
    {
      title: vscode.l10n.t('Convert to Cursor'),
      heading: vscode.l10n.t('Convert PNG images to cursors'),
      about: vscode.l10n.t('Each PNG becomes a .cur cursor. The hotspot is the pixel that points, counted from the top left; a PNG cannot hold it.'),
      files: images.map(({ uri, image }) => ({ name: getFileName(uri), detail: `${image.width}×${image.height}` })),
      skipped,
      fields: [
        { kind: 'number', id: 'hotspotX', label: vscode.l10n.t('Hotspot x'), min: 0, unit: 'px' },
        { kind: 'number', id: 'hotspotY', label: vscode.l10n.t('Hotspot y'), min: 0, unit: 'px' },
        OUTPUT_FIELD,
      ],
      values: { hotspotX: 0, hotspotY: 0, output: 'beside' },
      review: ({ hotspotX, hotspotY, output }) => {
        const review = createReview();
        const problems = new Set(
          images.flatMap(({ image }) => {
            const parsed = parseHotspot(`${String(hotspotX)},${String(hotspotY)}`, image.width, image.height);

            return typeof parsed === 'string' ? [parsed] : [];
          }),
        );
        const fallback = images.filter(({ uri }) => !canWriteBeside(uri)).length;

        review.errors.push(...problems);
        if (output === 'beside' && fallback) {
          review.notes.push(vscode.l10n.t('{0} of the images are in an archive or the base game, so their cursors go to a folder you choose.', fallback));
        }
        noteDroppedCopies(review, images.map(({ uri }) => uri), output);
        return review;
      },
      convert: async ({ hotspotX, hotspotY, output }, run) => {
        const outputs = await resolveOutputUris(
          images.map(({ uri }) => uri),
          images.map(({ uri }) => `${getBaseName(uri)}.cur`),
          output,
          canWriteBeside,
        );

        if (!outputs) {
          return vscode.l10n.t('Nothing written');
        }

        let written = 0;

        for (const [at, { uri, image }] of images.entries()) {
          if (run.isCancelled()) {
            break;
          }
          run.progress(vscode.l10n.t('Converting {0}', getFileName(uri)), at / images.length);
          try {
            await vscode.workspace.fs.writeFile(
              outputs[at],
              writeCur([{ ...image, hotspotX: Number(hotspotX), hotspotY: Number(hotspotY) }]),
            );
            written++;
            run.log(`${getFileName(uri)} → ${getFileName(outputs[at])}, hotspot ${String(hotspotX)},${String(hotspotY)}`);
          } catch (error) {
            run.log(`${getFileName(uri)}: ${describeError(error)}`, true);
          }
        }
        return vscode.l10n.t('{0} of {1} converted', written, images.length);
      },
    },
    values,
  );
};

export const registerCursorConversionCommands = (
  extensionUri: vscode.Uri,
  archives: ArchiveModel,
): vscode.Disposable =>
  vscode.Disposable.from(
    registerCommand('bigfs.exportCursorPng', (target: CommandTarget, frameIndex?: unknown) =>
      exportCursorAsPng(archives, target, frameIndex),
    ),
    registerCommand('bigfs.convertPngToCursor', (target?: unknown, selection?: unknown, values?: ConverterValues) =>
      convertPngsToCursors(extensionUri, archives, target, selection, values),
    ),
  );
