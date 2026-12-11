import * as vscode from 'vscode';
import { createReview } from '../../core/converterDialog';
import type { ConverterField, ConverterReview, ConverterValues } from '../../core/converterDialog';
import { CONVERTER_FILE_TYPES } from '../../core/converterFileTypes';
import { describeError } from '../../core/errors';
import { decodeDds, decodeTga } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { createScaler } from '../../game/textureUpscale/createScaler';
import { encodeUpscaledTexture } from '../../game/textureUpscale/encodeUpscaledTexture';
import { upscaleTexture } from '../../game/textureUpscale/upscaleTexture';
import type { UpscaleOptions } from '../../game/textureUpscale/upscaleTexture';
import { decodePng, encodePng } from '../../node/png';
import { collectConverterFiles } from '../../platform/collectConverterFiles';
import { resolveOutputUris } from '../../platform/resolveOutputUris';
import { openConverterDialog } from '../../platform/webview/openConverterDialog';
import type { ConversionRun } from '../../platform/webview/openConverterDialog';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { askWriteTarget } from '../../services/archives/askWriteTarget';
import { toUris } from '../../services/archives/commandTarget';
import { findModCopy } from '../../services/archives/modCopies';
import type { ModTarget } from '../../services/archives/modTargets';
import { planModCopies } from '../../services/archives/writeModCopies';
import type { WriteTargetStore } from '../../services/archives/writeTargets';
import type { ModelEdits } from '../../services/createModelEdits';

const MAX_SOURCE_SIDE = 4096;
const MAX_COMPARE_PIXELS = 4096 * 4096;
const LARGE_SIDE = 2048;

export interface UpscaleContext {
  extensionUri: vscode.Uri;
  archives: ArchiveModel;
  modelEdits: ModelEdits;
  targets: WriteTargetStore;
}

const getFileName = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf('/') + 1);

const readImage = (name: string, bytes: Uint8Array): RgbaImage => {
  const image = /\.png$/i.test(name) ? decodePng(bytes) : /\.dds$/i.test(name) ? decodeDds(bytes).levels[0] : decodeTga(bytes).levels[0];

  if (!image || image.width > MAX_SOURCE_SIDE || image.height > MAX_SOURCE_SIDE) {
    throw new Error(image ? vscode.l10n.t('{0}×{1} is larger than {2} on a side', image.width, image.height, MAX_SOURCE_SIDE) : vscode.l10n.t('No image in it'));
  }
  return image;
};

const resolveModUris = async (context: UpscaleContext, sources: readonly vscode.Uri[]): Promise<vscode.Uri[] | string | undefined> => {
  const copies = await Promise.all(sources.map((uri) => findModCopy(context.archives, uri)));
  const missing = sources.filter((_, at) => !copies[at]);

  if (missing.length) {
    return vscode.l10n.t('{0} has no game path a mod could override it at.', missing.map(getFileName).join(', '));
  }
  const asked = await askWriteTarget(context.archives, context.targets, sources[0], {
    placeholder: vscode.l10n.t('The mod archive or folder the upscaled textures go into, each at its game path'),
    chooseTitle: vscode.l10n.t('Archive the upscaled textures go into'),
    newTitle: vscode.l10n.t('New archive the upscaled textures go into'),
    describeGone: (name) => vscode.l10n.t('{0} came with the game or is gone, so the textures cannot go into it', name),
  });

  if (typeof asked !== 'object') {
    return asked;
  }
  const target: ModTarget = { kind: asked.kind, fsPath: asked.fsPath };
  const plan = await planModCopies(context.archives, copies.map((copy) => copy!), target);

  if (plan.existing.length) {
    const replace = vscode.l10n.t('Replace');
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t('{0} holds {1} already. Replace them with the upscaled textures?', asked.label, plan.existing.join(', ')),
      { modal: true },
      replace,
    );

    if (answer !== replace) {
      return undefined;
    }
  }
  return plan.files.map(({ uri }) => uri);
};

const SHARPEN_STOPS = new Map([
  ['light', 2],
  ['medium', 1],
  ['strong', 0],
]);

export const createUpscaleFields = (): ConverterField[] => [
  {
    kind: 'select',
    id: 'method',
    label: vscode.l10n.t('Upscaler'),
    options: [
      { value: 'lanczos', label: vscode.l10n.t('Lanczos3 (sharp, invents nothing)') },
      { value: 'xbrz', label: vscode.l10n.t('xBRZ (flat, few-colour art)') },
    ],
  },
  {
    kind: 'select',
    id: 'scale',
    label: vscode.l10n.t('Scale'),
    options: [
      { value: '2', label: '2×' },
      { value: '4', label: '4×' },
    ],
  },
  {
    kind: 'select',
    id: 'sharpen',
    label: vscode.l10n.t('Sharpen'),
    options: [
      { value: 'off', label: vscode.l10n.t('Off') },
      { value: 'light', label: vscode.l10n.t('Light') },
      { value: 'medium', label: vscode.l10n.t('Medium') },
      { value: 'strong', label: vscode.l10n.t('Strong') },
    ],
  },
  { kind: 'checkbox', id: 'tiling', label: vscode.l10n.t('Texture tiles (its edges continue on the opposite side, as terrain does)') },
  { kind: 'checkbox', id: 'powerOfTwo', label: vscode.l10n.t('Round each side to a power of two') },
  {
    kind: 'select',
    id: 'output',
    label: vscode.l10n.t('Write to'),
    options: [
      { value: 'mod', label: vscode.l10n.t('A mod, each at its game path (as Copy to Mod)') },
      { value: 'folder', label: vscode.l10n.t('A folder I choose') },
      { value: 'edit', label: vscode.l10n.t('The texture itself, as an unsaved edit') },
    ],
  },
];

export interface UpscaleFiles {
  names: readonly string[];
  canEdit: boolean;
}

export const readUpscaleOptions = ({ scale, sharpen, tiling, powerOfTwo }: ConverterValues): UpscaleOptions => ({
  scale: Number(scale) === 4 ? 4 : 2,
  isTiling: tiling === true,
  isPowerOfTwo: powerOfTwo === true,
  sharpness: SHARPEN_STOPS.get(String(sharpen)),
});

export const reviewUpscale = ({ method, scale, sharpen, output }: ConverterValues, files: UpscaleFiles): ConverterReview => {
  const review = createReview();
  const factor = Number(scale);

  review.notes.push(
    method === 'xbrz'
      ? vscode.l10n.t('xBRZ keeps flat, few-colour art crisp and rounds its diagonals; painted textures come out flat.')
      : vscode.l10n.t('Lanczos3 keeps what detail there is and invents none: right for painted and photographic textures.'),
  );
  if (SHARPEN_STOPS.has(String(sharpen))) {
    review.notes.push(
      vscode.l10n.t('Sharpen runs AMD FidelityFX RCAS after the upscale: edges gain contrast, never so much that a colour clips, and flat areas stay as they are. It also brings out the blocks a compressed DDS has.'),
    );
  }
  review.warnings.push(
    factor === 4
      ? vscode.l10n.t('4× makes each texture 16 times the memory, in the game and in a map\'s texture budget. Sides past {0} may not load on older graphics cards.', LARGE_SIDE)
      : vscode.l10n.t('2× makes each texture 4 times the memory, in the game and in a map\'s texture budget. Sides past {0} may not load on older graphics cards.', LARGE_SIDE),
  );
  if (output === 'edit' && !files.canEdit) {
    review.errors.push(
      files.names.length === 1
        ? vscode.l10n.t('{0} ships with the game, which bigFS keeps unchanged; write it into a mod instead.', files.names[0])
        : vscode.l10n.t('An unsaved edit takes one texture at a time; write several into a mod or a folder.'),
    );
  }
  return review;
};

export const upscaleTextures = async (
  context: UpscaleContext,
  target?: unknown,
  selection?: unknown,
  values?: ConverterValues,
): Promise<void> => {
  const files = await collectConverterFiles(toUris(target, selection), CONVERTER_FILE_TYPES.upscale);

  if (!files) {
    return;
  }

  const isWritable = (uri: vscode.Uri) => !context.archives.isReadOnlyUri(uri);
  const canEdit = files.accepted.length === 1 && isWritable(files.accepted[0]);

  await openConverterDialog(
    context.extensionUri,
    {
      title: vscode.l10n.t('Upscale Textures'),
      heading: vscode.l10n.t('Upscale textures'),
      about: vscode.l10n.t('Low-resolution TGA, DDS or PNG textures to two or four times their size, each written in its own format.'),
      files: files.accepted.map((uri) => ({ name: getFileName(uri) })),
      skipped: files.skipped,
      fields: createUpscaleFields(),
      values: { method: 'lanczos', scale: '2', sharpen: 'off', tiling: false, powerOfTwo: true, output: canEdit ? 'edit' : 'mod' },
      review: (values) => reviewUpscale(values, { names: files.accepted.map(getFileName), canEdit }),
      convert: async (chosen, run: ConversionRun) => {
        const { method, output } = chosen;
        const options = readUpscaleOptions(chosen);
        const sources = files.accepted;
        const names = sources.map(getFileName);
        const outputs =
          output === 'edit'
            ? sources
            : output === 'folder'
              ? await resolveOutputUris(sources, names, 'folder', () => false)
              : await resolveModUris(context, sources);

        if (typeof outputs === 'string') {
          throw new Error(outputs);
        }
        if (!outputs) {
          return vscode.l10n.t('Nothing written');
        }

        let written = 0;
        const entries: { uri: vscode.Uri; content: Uint8Array }[] = [];

        for (const [at, source] of sources.entries()) {
          if (run.isCancelled()) {
            break;
          }
          run.progress(vscode.l10n.t('Upscaling {0}', names[at]), at / sources.length);
          await new Promise((resolve) => setTimeout(resolve, 0));
          try {
            const started = Date.now();
            const original = context.modelEdits.find(source, names[at])?.content ?? (await vscode.workspace.fs.readFile(source));
            const image = readImage(names[at], original);
            const upscaled = upscaleTexture(image, options, createScaler(method === 'xbrz' ? 'xbrz' : 'lanczos', options.scale));
            const encoded = encodeUpscaledTexture(names[at], original, upscaled, encodePng);

            if (output === 'edit') {
              await context.modelEdits.apply(source, [{ uri: source, content: encoded.content }], vscode.l10n.t('Upscale {0}×', options.scale));
            } else if (output === 'folder' || outputs[at].scheme === 'file') {
              await vscode.workspace.fs.writeFile(outputs[at], encoded.content);
            } else {
              entries.push({ uri: outputs[at], content: encoded.content });
            }
            written++;
            if (at === 0 && upscaled.width * upscaled.height <= MAX_COMPARE_PIXELS) {
              run.compare(names[at], image, upscaled);
            }
            run.log(
              vscode.l10n.t('{0}: {1}×{2} to {3}×{4}, {5}, in {6} s', names[at], image.width, image.height, upscaled.width, upscaled.height, encoded.format, ((Date.now() - started) / 1000).toFixed(1)) +
                (Math.max(upscaled.width, upscaled.height) > LARGE_SIDE ? vscode.l10n.t('; larger than {0} on a side', LARGE_SIDE) : ''),
            );
          } catch (error) {
            run.log(`${names[at]}: ${describeError(error)}`, true);
          }
        }
        if (entries.length) {
          await context.archives.writeFiles(entries);
        }
        return output === 'edit'
          ? vscode.l10n.t('Upscaled as an unsaved edit: Ctrl+S writes it, Ctrl+Z takes it back')
          : vscode.l10n.t('{0} of {1} upscaled', written, sources.length);
      },
    },
    values,
  );
};
