import * as vscode from 'vscode';
import path from 'path';
import { readFile } from 'fs/promises';
import { OUTPUT_FIELD, createReview } from '../../core/converterDialog';
import type { ConverterValues } from '../../core/converterDialog';
import { CONVERTER_FILE_TYPES } from '../../core/converterFileTypes';
import { readGltf } from '../../formats/gltf/readGltf';
import { readGltfImages } from '../../formats/gltf/readGltfImages';
import { TEXTURE_TARGETS } from '../../formats/texture/textureTargets';
import type { TextureTarget } from '../../formats/texture/textureTargets';
import { createW3dFromGltf, getW3dModelName } from '../../game/modelExchange/createW3dFromGltf';
import type { BlenderProgram } from '../../node/launchBlender';
import { createModelWorkFolder, removeModelWorkFolder } from '../../node/modelWorkFolder';
import { runBlenderScript } from '../../node/runBlenderScript';
import { collectConverterFiles } from '../../platform/collectConverterFiles';
import { noteDroppedCopies } from '../../platform/noteDroppedCopies';
import { resolveOutputUris } from '../../platform/resolveOutputUris';
import { openConverterDialog } from '../../platform/webview/openConverterDialog';
import type { ConversionRun } from '../../platform/webview/openConverterDialog';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { toUris } from '../../services/archives/commandTarget';
import { resolveBlender } from './editModelInBlender';
import { convertEachFile } from '../../platform/webview/convertEachFile';
import { toTextureName, writeConvertedModel } from './writeConvertedModel';

const BLENDER_TIMEOUT = 5 * 60_000;
const MAX_SIDE_FILE = 512 * 1024 * 1024;
const NO_TEXTURES = 'none';

const getFileName = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf('/') + 1);
const getExtension = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const getStem = (name: string) => name.replace(/\.[^.]*$/, '');
const isGltf = (uri: vscode.Uri) => ['glb', 'gltf'].includes(getExtension(getFileName(uri)));

const readSideFiles = async (source: vscode.Uri, bytes: Uint8Array): Promise<Map<string, Uint8Array>> => {
  const files = new Map<string, Uint8Array>();

  if (getExtension(getFileName(source)) !== 'gltf') {
    return files;
  }
  let document: { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[] };

  try {
    document = JSON.parse(new TextDecoder().decode(bytes)) as typeof document;
  } catch {
    return files;
  }
  const uris = [...(document.buffers ?? []), ...(document.images ?? [])]
    .map((each) => each?.uri)
    .filter((uri): uri is string => typeof uri === 'string' && !uri.startsWith('data:') && !/^[a-z][a-z0-9+.-]*:/i.test(uri));

  for (const uri of new Set(uris)) {
    try {
      const target = vscode.Uri.joinPath(source, '..', decodeURIComponent(uri));
      const stat = await vscode.workspace.fs.stat(target);

      if (stat.size <= MAX_SIDE_FILE) {
        files.set(uri, await vscode.workspace.fs.readFile(target));
      }
    } catch {
    }
  }
  return files;
};

const exportWithBlender = async (
  extensionUri: vscode.Uri,
  blender: BlenderProgram,
  source: vscode.Uri,
  run: ConversionRun,
): Promise<Uint8Array> => {
  const { work } = await createModelWorkFolder();

  try {
    const output = path.join(work, 'model.glb');
    const marker = path.join(work, 'model.json');
    const script = vscode.Uri.joinPath(extensionUri, 'assets', 'modelBridge', 'convert_to_glb.py').fsPath;
    const isBlend = getExtension(getFileName(source)) === 'blend';
    const ended = await runBlenderScript(blender, script, ['--input', source.fsPath, '--output', output, '--marker', marker], {
      file: isBlend ? source.fsPath : undefined,
      cwd: work,
      timeout: BLENDER_TIMEOUT,
    });
    const said = await readFile(marker, 'utf8')
      .then((text) => JSON.parse(text) as { ok?: boolean; error?: string; materialsFromLook?: number; missingImages?: string[] })
      .catch(() => undefined);

    if (ended.isTimedOut) {
      throw new Error(vscode.l10n.t('Blender took longer than {0} minutes and was stopped', BLENDER_TIMEOUT / 60_000));
    }
    if (!said?.ok) {
      throw new Error(said?.error ?? vscode.l10n.t('Blender ended without converting it: {0}', ended.output.trim().split('\n').slice(-3).join(' ')));
    }
    if (said.materialsFromLook) {
      run.log(vscode.l10n.t('{0}: {1} materials without W3D settings take them from how they look', getFileName(source), said.materialsFromLook));
    }
    if (said.missingImages?.length) {
      run.log(vscode.l10n.t('{0}: Blender could not find the images {1}', getFileName(source), said.missingImages.join(', ')), true);
    }
    return new Uint8Array(await readFile(output));
  } finally {
    await removeModelWorkFolder(work);
  }
};

export const convertModels = async (
  extensionUri: vscode.Uri,
  archives: ArchiveModel,
  target?: unknown,
  selection?: unknown,
  values?: ConverterValues,
): Promise<void> => {
  const files = await collectConverterFiles(toUris(target, selection), CONVERTER_FILE_TYPES.model);

  if (!files) {
    return;
  }
  const canWriteBeside = (uri: vscode.Uri) => uri.scheme === 'file' && !archives.isReadOnlyUri(uri);
  const needsBlender = files.accepted.some((uri) => !isGltf(uri));

  await openConverterDialog(
    extensionUri,
    {
      title: vscode.l10n.t('Convert to W3D Model'),
      heading: vscode.l10n.t('Convert models to W3D'),
      about: vscode.l10n.t(
        'A Blender file (.blend), glTF (.glb, .gltf), FBX, OBJ or Collada model to a W3D model named after its file, a clip file for each animation, and its textures. Materials and meshes keep the W3D settings the bigFS W3D add-on gives them; the others take them from how they look.',
      ),
      files: files.accepted.map((uri) => ({ name: getFileName(uri) })),
      skipped: files.skipped,
      fields: [
        {
          kind: 'select',
          id: 'target',
          label: vscode.l10n.t('Textures'),
          options: [
            ...TEXTURE_TARGETS.map(({ target: value, label, description }) => ({ value, label: `${label} (${description})` })),
            { value: NO_TEXTURES, label: vscode.l10n.t('None: write the model alone') },
          ],
        },
        OUTPUT_FIELD,
      ],
      values: { target: 'DXT5', output: 'beside' },
      review: ({ output }) => {
        const review = createReview();
        const fallback = files.accepted.filter((uri) => !canWriteBeside(uri)).length;

        if (needsBlender) {
          review.notes.push(vscode.l10n.t('.blend, FBX, OBJ and Collada files are read by Blender 4.2 or later, run in the background.'));
        }
        if (output === 'beside' && fallback) {
          review.notes.push(vscode.l10n.t('{0} of the models are in an archive or the base game, so their W3D goes to a folder you choose.', fallback));
        }
        noteDroppedCopies(review, files.accepted, output);
        return review;
      },
      convert: async ({ target: format, output }, run) => {
        const names = files.accepted.map((uri) => getW3dModelName(getStem(getFileName(uri))));
        const outputs = await resolveOutputUris(
          files.accepted,
          names.map((name) => `${name.toLowerCase()}.w3d`),
          output,
          canWriteBeside,
        );

        const textureTarget = TEXTURE_TARGETS.find((each) => each.target === format)?.target as TextureTarget | undefined;
        let blender: BlenderProgram | undefined;
        const written = new Set<string>();

        return convertEachFile(files.accepted, outputs, run, { name: getFileName }, async (source, target, at) => {
          let bytes: Uint8Array;

          if (isGltf(source)) {
            bytes = await vscode.workspace.fs.readFile(source);
          } else {
            blender ??= await resolveBlender();
            if (!blender) {
              run.log(vscode.l10n.t('{0}: needs Blender, which was not found', getFileName(source)), true);
              return 'skipped';
            }
            run.progress(vscode.l10n.t('Blender reads {0}', getFileName(source)), at / files.accepted.length);
            bytes = await exportWithBlender(extensionUri, blender, source, run);
          }
          const sideFiles = await readSideFiles(source, bytes);
          const result = createW3dFromGltf(names[at], bytes, toTextureName, { readBuffer: (uri) => sideFiles.get(uri) });

          if ('error' in result) {
            run.log(`${getFileName(source)}: ${result.error}`, true);
            return 'skipped';
          }
          const read = readGltf(bytes, (uri) => sideFiles.get(uri));

          return writeConvertedModel({
            source: getFileName(source),
            target,
            files: result.files,
            findings: result.findings,
            images: 'error' in read ? [] : readGltfImages(read, (uri) => sideFiles.get(uri)),
            textureTarget,
            written,
            isReadOnly: (uri) => archives.isReadOnlyUri(uri),
            run,
          });
        });
      },
    },
    values,
  );
};
