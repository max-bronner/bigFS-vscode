import * as vscode from 'vscode';
import type { FileEdit } from '../../core/fileEdits';
import { editLines, planAppend, trimTrailingEmptyLines } from '../../core/lineEdit';
import type { LineEdit } from '../../core/lineEdit';
import { findLoadingFolder } from '../../game/install/legendLoads';
import { describePlacement } from '../../game/objects/planDefinitionCopy';
import { saveDocuments } from '../../platform/saveDocuments';
import { getGamePath } from '../archives/findFileVersions';
import { findCommonGamePath, openModGame, readCopyTarget, readModLoads } from '../archives/modGame';
import { writeModEdits } from '../archives/writeModEdits';
import type { WriteTarget } from '../archives/writeTargets';
import { checkTargetName, pickWriteTarget, readOwnedFile, readPlacementHolder } from '../definitions/copyDefinitionIntoMod';
import type { CopyOutcome, UnwrittenOutcome } from '../definitions/copyDefinitionIntoMod';
import { openEditedFile, toAppliedOutcome, writeFileEdits } from '../definitions/definitionEdits';
import { readWorkspaceLines } from '../ini/workspaceText';
import type { DefinitionEditServices } from '../definitions/definitionEdits';
import { NEW_DEFINITIONS_URI, writeBlocks } from './fxDraft';
import type { FxDraft, PlacedBlock } from './fxDraft';

const DEFAULT_PATHS: Record<string, string> = {
  fxlist: 'data/ini/fxlist.ini',
  fxparticlesystem: 'data/ini/fxparticlesystem.ini',
};

interface Output {
  kind: 'edit' | 'create';
  version: number;
  original: readonly string[];
  lines: string[];
  copied?: string;
}

interface Moved {
  from: string;
  to: string;
  blocks?: { keyword: string; name: string }[];
}

const toChanged = (name: string): CopyOutcome => ({
  kind: 'refused',
  reason: vscode.l10n.t('{0} changed in its file since you edited it here, so nothing was saved. Discard your changes to read it again.', name),
});

const toLineEdit = (before: readonly string[], after: readonly string[]): LineEdit => {
  let start = 0;
  let end = 0;

  while (start < before.length && start < after.length && before[start] === after[start]) {
    start++;
  }
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) {
    end++;
  }
  return { line: start, remove: before.length - start - end, insert: after.slice(start, after.length - end) };
};

const planModOutputs = async (
  services: DefinitionEditServices,
  draft: FxDraft,
  mod: WriteTarget,
  from: vscode.Uri,
  owned: readonly string[],
  created: readonly PlacedBlock[],
  outputs: Map<string, Output>,
): Promise<Moved[] | CopyOutcome> => {
  const game = await openModGame(services, mod);
  const moved: Moved[] = [];
  const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

  for (const uri of owned) {
    const source = vscode.Uri.parse(uri);
    const entryPath = getGamePath(services.archives, source);
    const copy = await readOwnedFile(services.archives, mod, game, source);

    if (!entryPath || typeof copy === 'string') {
      return refuse(copy === 'stale' || typeof copy !== 'string' ? vscode.l10n.t('{0} is not at a path the game loads', source.path) : copy);
    }

    const placed = draft.place(uri, copy.lines);

    if (typeof placed === 'string') {
      return toChanged(placed);
    }
    outputs.set(copy.uri, { kind: 'create', version: 0, original: copy.lines, lines: writeBlocks(copy.lines, placed), copied: entryPath });
    moved.push({ from: uri, to: copy.uri });
  }

  if (!created.length) {
    return moved;
  }

  const loads = await readModLoads(game);

  for (const { block } of created) {
    const { keyword, name } = block;
    const commonPath = findCommonGamePath(services, keyword, from) ?? DEFAULT_PATHS[keyword.toLowerCase()];
    const loadingFolder = findLoadingFolder(commonPath, loads);
    const placement = loadingFolder ? `${loadingFolder}/${name}.ini` : commonPath;
    const target = await readCopyTarget(mod, game, placement);

    if (typeof target === 'string') {
      return refuse(target);
    }

    let output = outputs.get(target.uri);

    if (!output) {
      const isGameFile = target.kind === 'create' && (await readPlacementHolder(game.root, placement, game.isModFile)).kind === 'game';

      output = {
        kind: target.kind === 'append' ? 'edit' : 'create',
        version: target.kind === 'append' ? target.version : 0,
        original: target.lines,
        lines: [...target.lines],
        ...(isGameFile ? { copied: placement } : {}),
      };
      outputs.set(target.uri, output);
    }

    const held = checkTargetName({ ...target, lines: output.lines }, placement, keyword, name);

    if (held) {
      return refuse(held);
    }
    output.lines = editLines(output.lines, planAppend(output.lines, block.lines));

    const entry = moved.find((each) => each.from === NEW_DEFINITIONS_URI && each.to === target.uri);

    if (entry) {
      entry.blocks!.push({ keyword, name });
    } else {
      moved.push({ from: NEW_DEFINITIONS_URI, to: target.uri, blocks: [{ keyword, name }] });
    }
  }
  return moved;
};

const confirmCopies = async (outputs: ReadonlyMap<string, Output>): Promise<boolean> => {
  const copies = [...outputs.values()].filter((each) => each.copied);

  return (
    !copies.length ||
    (await vscode.window.showWarningMessage(
      vscode.l10n.t('Save by copying these files of the game into the mod?'),
      {
        modal: true,
        detail: copies.map((each) => `${each.copied}: ${describePlacement(each.copied!, { kind: 'game', lineCount: each.original.length })}`).join('\n'),
      },
      vscode.l10n.t('Copy'),
    )) !== undefined
  );
};

export const saveFxDraft = async (services: DefinitionEditServices, draft: FxDraft, from: vscode.Uri, isAsking: boolean): Promise<CopyOutcome> => {
  const outputs = new Map<string, Output>();
  const drafted = draft.uris.filter((uri) => uri !== NEW_DEFINITIONS_URI);
  const owned = drafted.filter((uri) => services.archives.isReadOnlyUri(vscode.Uri.parse(uri)));
  const moved: Moved[] = [];
  const text = vscode.l10n.t('Saved the FX changes');
  const created = draft.place(NEW_DEFINITIONS_URI, []);

  if (typeof created === 'string') {
    return toChanged(created);
  }
  for (const uri of drafted.filter((each) => !owned.includes(each))) {
    const file = await openEditedFile(services, vscode.Uri.parse(uri));
    const placed = draft.place(uri, file.lines);

    if (typeof placed === 'string') {
      return toChanged(placed);
    }
    outputs.set(uri, { kind: 'edit', version: file.version, original: file.lines, lines: writeBlocks(file.lines, placed) });
    moved.push({ from: uri, to: uri });
  }

  let mod: WriteTarget | undefined;

  if (owned.length || created.length) {
    const picked = await pickWriteTarget(services, from, isAsking);

    if (!('mod' in picked)) {
      return picked;
    }
    mod = picked.mod;

    const planned = await planModOutputs(services, draft, mod, from, owned, created, outputs);

    if (!Array.isArray(planned)) {
      return planned;
    }
    moved.push(...planned);
    if (isAsking && !(await confirmCopies(outputs))) {
      return { kind: 'cancelled' };
    }
  }

  const edits: FileEdit[] = [...outputs].map(
    ([uri, output]): FileEdit =>
      output.kind === 'create'
        ? { kind: 'create', uri, lines: trimTrailingEmptyLines(output.lines) }
        : { kind: 'edit', uri, version: output.version, edit: toLineEdit(output.original, output.lines) },
  );
  const written = mod ? await writeModEdits(services, mod, edits, text, isAsking) : await writeFileEdits(services, edits, text);

  if (written !== 'applied') {
    return written;
  }
  await saveDocuments(edits);
  draft.commit(await Promise.all(moved.map(async (each) => ({ ...each, lines: await readWorkspaceLines(vscode.Uri.parse(each.to)) }))));
  return toAppliedOutcome(edits, text);
};
