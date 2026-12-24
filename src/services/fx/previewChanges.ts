import * as vscode from 'vscode';
import type { FileEdit } from '../../core/fileEdits';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import type { IniDefinition } from '../../formats/particles/particleDefinitions';
import { applyPendingChanges, planPendingChanges } from '../../formats/particles/particlePendingChanges';
import type { PendingChanges } from '../../formats/particles/particlePendingChanges';
import { duplicateDefinition } from '../../game/objects/duplicateDefinition';
import { getGamePath } from '../archives/findFileVersions';
import { getTargetUri } from '../archives/writeTargets';
import { findViewUri } from '../definitions/findViewUri';
import { pickWriteTarget } from '../definitions/copyDefinitionIntoMod';
import type { CopyOutcome, UnwrittenOutcome } from '../definitions/copyDefinitionIntoMod';
import { toAppliedOutcome, writeFileEdits } from '../definitions/definitionEdits';
import type { DefinitionEditServices } from '../definitions/definitionEdits';
import { openDefinitionFile, writeDefinitionEdit, writeNewDefinition } from './composedEffects';
import type { CreatedOutcome, EffectEditRequest, OpenedDefinitionFile } from './composedEffects';

export interface PreviewedDefinition {
  uri: vscode.Uri;
  name: string;
}

const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

interface ChangedDefinition {
  file: OpenedDefinitionFile;
  definition: IniDefinition;
}

const findNamed = (lines: readonly string[], name: string) =>
  findParticleDefinitions(lines.join('\n')).find((each) => each.name.toLowerCase() === name.toLowerCase());

const isSameBlock = (a: readonly string[], aDefinition: IniDefinition, b: readonly string[], bDefinition: IniDefinition) =>
  aDefinition.endLine - aDefinition.startLine === bDefinition.endLine - bDefinition.startLine &&
  a.slice(aDefinition.startLine, aDefinition.endLine + 1).every((line, at) => line === b[bDefinition.startLine + at]);

const describeUri = (uri: vscode.Uri) => vscode.workspace.asRelativePath(uri);

const findChangedDefinition = async (
  services: DefinitionEditServices,
  previewed: PreviewedDefinition,
  request: EffectEditRequest,
): Promise<ChangedDefinition | UnwrittenOutcome> => {
  const file = await openDefinitionFile(services, previewed.uri);

  if (!file) {
    return refuse(vscode.l10n.t('{0} could not be read', describeUri(previewed.uri)));
  }

  const definition = findNamed(file.lines, previewed.name);

  if (!definition) {
    return refuse(vscode.l10n.t('{0} is no longer in {1}', previewed.name, describeUri(previewed.uri)));
  }
  if (!file.isReadOnly) {
    return { file, definition };
  }

  const picked = await pickWriteTarget(services, findViewUri(services, previewed.uri), request.isAsking);
  const gamePath = getGamePath(services.archives, previewed.uri);

  if (!('mod' in picked)) {
    return picked;
  }
  if (!gamePath) {
    return refuse(vscode.l10n.t('{0} is not at a path the game loads', describeUri(previewed.uri)));
  }

  const own = getTargetUri(picked.mod, gamePath);

  if (!(await vscode.workspace.fs.stat(own).then(() => true, () => false))) {
    return { file, definition };
  }

  const ownFile = await openDefinitionFile(services, own);
  const ownDefinition = ownFile && findNamed(ownFile.lines, previewed.name);

  if (!ownFile || !ownDefinition) {
    return refuse(vscode.l10n.t("The mod's own version of {0} does not hold {1}", describeUri(own), previewed.name));
  }
  if (ownFile.isReadOnly) {
    return refuse(vscode.l10n.t("The mod's own version of {0} is read-only, so {1} cannot be changed in it", describeUri(own), previewed.name));
  }
  if (!isSameBlock(file.lines, definition, ownFile.lines, ownDefinition)) {
    return refuse(vscode.l10n.t("The mod's own version of {0} writes {1} otherwise: preview it there to change it", describeUri(own), previewed.name));
  }
  return { file: ownFile, definition: ownDefinition };
};

export const applyPreviewChanges = async (
  services: DefinitionEditServices,
  previewed: PreviewedDefinition,
  changes: PendingChanges,
  request: EffectEditRequest,
): Promise<CopyOutcome> => {
  const found = await findChangedDefinition(services, previewed, request);

  if ('kind' in found) {
    return found;
  }

  const { file, definition } = found;
  const edit = planPendingChanges(file.lines, definition.startLine, changes);

  if (!edit) {
    return refuse(vscode.l10n.t('The values are written so already'));
  }

  const snapshot = { startLine: definition.startLine, lines: file.lines.slice(definition.startLine, definition.endLine + 1) };
  const text = vscode.l10n.t('Wrote the changed values of {0}', definition.name);

  return writeDefinitionEdit(services, file, snapshot, edit, definition.name, text, findViewUri(services, previewed.uri), request);
};

const askVariantName = (name: string) =>
  vscode.window.showInputBox({
    prompt: vscode.l10n.t('Name of the variant of {0}, with the values in the preview', name),
    value: `${name}_Variant`,
    validateInput: (value) => (/^[A-Za-z0-9_]+$/.test(value) ? undefined : vscode.l10n.t('One word: letters, digits and _')),
  });

export const writePreviewVariant = async (
  services: DefinitionEditServices,
  previewed: PreviewedDefinition,
  changes: PendingChanges,
  request: EffectEditRequest & { name?: string },
): Promise<CreatedOutcome> => {
  const found = await findChangedDefinition(services, previewed, request);

  if ('kind' in found) {
    return found;
  }

  const { file, definition } = found;
  const changed = applyPendingChanges(file.lines.join('\n'), definition.startLine, changes)!;
  const lines = changed.text.split('\n').slice(changed.definition.startLine, changed.definition.endLine + 1);
  const isList = definition.keyword === 'FXList';

  if (file.isReadOnly) {
    if (definition.keyword === 'ParticleSystem') {
      return refuse(vscode.l10n.t('{0} is written in the flat form, so its variant can go only beside it in a file bigFS writes, not into the mod', definition.name));
    }
    return writeNewDefinition(services, findViewUri(services, previewed.uri), request.name, request, {
      kind: isList ? 'fxList' : 'particleSystem',
      lines,
      suggestion: `${definition.name}_Variant`,
      sourceUri: previewed.uri,
      label: (name) => vscode.l10n.t('Variant {0} of {1}', name, definition.name),
      describe: (name, where) => vscode.l10n.t('Wrote {0} into {1}; {2} keeps its values', name, where, definition.name),
    });
  }

  const name = request.name ?? (request.isAsking ? await askVariantName(definition.name) : undefined);

  if (!name) {
    return request.isAsking ? { kind: 'cancelled' } : refuse(vscode.l10n.t('The new definition needs a name'));
  }

  const copy = duplicateDefinition(lines, 0, lines.length - 1, name);
  const edits: FileEdit[] = [
    { kind: 'edit', uri: file.uri.toString(), version: file.version!, edit: { line: definition.endLine + 1, remove: 0, insert: ['', ...copy.lines] } },
  ];
  const text = vscode.l10n.t('{0} written after {1}; {2} keeps its values', name, definition.name, definition.name);
  const written = await writeFileEdits(services, edits, text);

  return written === 'applied' ? { ...(toAppliedOutcome(edits, text) as Extract<CopyOutcome, { kind: 'applied' }>), name } : written;
};
