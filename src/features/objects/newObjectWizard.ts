import * as vscode from 'vscode';
import { formatStrRecord } from '../../formats/str/sageStringRecords';
import {
  deriveButtonName,
  copyButton,
  copyObject,
  formatDisplayLabel,
  createInheritingObject,
  isLoadedObjectPath,
  chooseNewObjectEntryPath,
  planSlotLine,
} from '../../game/objects/newObject';
import type { NewObjectMode, PlannedBlock } from '../../game/objects/newObject';
import { parseSageIni, stripComment, tokenize } from '../../formats/ini/sageIniParser';
import type { SageBlock } from '../../formats/ini/sageIniParser';
import { insertLines, detectLineEnd } from '../../formats/ini/iniTextEdits';
import type { LineInsertion } from '../../formats/ini/iniTextEdits';
import {
  isArchiveUri,
  isEditable,
  readEntryText,
  saveEntryTexts,
} from '../../services/ini/archiveText';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { readWorkspaceText } from '../../services/ini/workspaceText';
import { registerCommand } from '../../platform/commands';

const TEMPLATES = ['Object', 'ChildObject', 'ObjectReskin'];
const NAME = /^[A-Za-z0-9_]+$/;

export interface NewObjectRequest {
  source: string;
  name: string;
  mode: NewObjectMode;
  text: string;
  commandSet?: string;
  folder?: string;
  dryRun?: boolean;
  quiet?: boolean;
}

export interface NewObjectFile {
  uri: vscode.Uri;
  change: 'create' | 'change';
}

export interface NewObjectResult {
  name: string;
  left: string[];
  files: NewObjectFile[];
}

interface Located {
  uri: vscode.Uri;
  lines: string[];
  block: SageBlock;
  name: string;
}

const firstName = (block: SageBlock) => block.name?.split(/\s+/)[0] ?? '';

interface EntryAdditions {
  uri: vscode.Uri;
  insertions: LineInsertion[];
  raw: string[];
}

const OBJECT_ENTRY = /^(.*\/)?(data\/ini\/object\/(?:.+\/)?[^/]+\.ini)$/i;

export const registerNewObjectWizard = (
  documents: SageIniDocuments,
  index: SageIniIndex,
  archiveModel: ArchiveModel,
): vscode.Disposable => {
  const findBlockAt = async (
    uri: vscode.Uri,
    line: number,
    keyword?: string,
  ): Promise<Located | undefined> => {
    const lines = (isArchiveUri(uri) ? await readEntryText(uri) : await readWorkspaceText(uri)).split(/\r?\n/);
    const block = parseSageIni(lines, await documents.getSchema()).blocks.find(
      (each) =>
        each.startLine <= line &&
        line <= each.endLine &&
        (!keyword || each.keyword.toLowerCase() === keyword.toLowerCase()),
    );

    return block && { uri, lines, block, name: firstName(block) };
  };

  const findTemplate = async (name: string) => {
    for (const keyword of TEMPLATES) {
      const [place] = index.findDefinitions(keyword, name);

      if (place) {
        return findBlockAt(place.uri, place.line);
      }
    }
    return undefined;
  };

  const findBuilders = async (source: string) => {
    const builders: { button: Located; set: Located }[] = [];

    for (const reference of index.findReferences('Object', source)) {
      const button = await findBlockAt(
        reference.uri,
        reference.line,
        'CommandButton',
      );

      if (!button) {
        continue;
      }
      for (const use of index.findReferences('CommandButton', button.name)) {
        const set = await findBlockAt(use.uri, use.line, 'CommandSet');

        if (set) {
          builders.push({ button, set });
        }
      }
    }
    return builders;
  };

  const askRequest = async (): Promise<NewObjectRequest | undefined> => {
    await index.whenReady();

    const names = [
      ...new Set(TEMPLATES.flatMap((keyword) => index.getNames(keyword))),
    ].sort();
    const source = (
      await vscode.window.showQuickPick(names, {
        title: vscode.l10n.t('New unit, hero or building (1/5): start from'),
        placeHolder: vscode.l10n.t('The object to start from'),
      })
    )?.trim();

    if (!source) {
      return undefined;
    }

    const name = await vscode.window.showInputBox({
      title: vscode.l10n.t('New unit, hero or building (2/5): name'),
      prompt: vscode.l10n.t('The new object\'s name in the INI'),
      value: `${source}_New`,
      validateInput: (value) =>
        !NAME.test(value)
          ? vscode.l10n.t('One word: letters, digits and _')
          : TEMPLATES.some(
                (keyword) => index.findDefinitions(keyword, value).length,
              )
            ? vscode.l10n.t('{0} exists already', value)
            : undefined,
    });

    if (!name) {
      return undefined;
    }

    const mode = await vscode.window.showQuickPick(
      [
        {
          label: vscode.l10n.t('Inherit'),
          detail: vscode.l10n.t('A ChildObject of {0}: write only what differs, and it follows changes to {1}', source, source),
          mode: 'inherit' as const,
        },
        {
          label: vscode.l10n.t('Copy'),
          detail: vscode.l10n.t('A full copy of {0}\'s definition, independent of it', source),
          mode: 'copy' as const,
        },
      ],
      { title: vscode.l10n.t('New unit, hero or building (3/5): inherit or copy') },
    );

    if (!mode) {
      return undefined;
    }

    const located = await findTemplate(source);
    const label = located?.lines
      .slice(located.block.startLine, located.block.endLine)
      .map((line) => tokenize(stripComment(line)))
      .find(
        (tokens) => tokens[0]?.text.toLowerCase() === 'displayname',
      )?.[1]?.text;
    const text = await vscode.window.showInputBox({
      title: vscode.l10n.t('New unit, hero or building (4/5): the name players see'),
      value: label ? (index.findString(label)?.text ?? name) : name,
    });

    if (text === undefined) {
      return undefined;
    }

    const sets = await findBuilders(source);
    const set = await vscode.window.showQuickPick(
      [
        ...sets.map(({ button, set }) => ({
          label: set.name,
          detail: vscode.l10n.t('Where {0} builds {1}', button.name, source),
          set: set.name,
        })),
        { label: vscode.l10n.t('No build button'), detail: '', set: undefined },
      ],
      { title: vscode.l10n.t('New unit, hero or building (5/5): built from') },
    );

    if (!set) {
      return undefined;
    }
    return { source, name, mode: mode.mode, text, commandSet: set.set };
  };

  const chooseTarget = async (
    original: Located,
    name: string,
    left: string[],
    given?: string,
  ): Promise<{ uri: vscode.Uri; sameFile: boolean } | undefined> => {
    const uri = original.uri;

    if (isArchiveUri(uri) && !archiveModel.isReadOnlyUri(uri)) {
      const node = archiveModel.getNode(uri);

      if (node) {
        const entry = chooseNewObjectEntryPath(node.entryPath, name);

        return {
          uri:
            entry.toLowerCase() === node.entryPath.toLowerCase()
              ? uri
              : uri.with({ path: `${node.archive.rootPath}/${entry}` }),
          sameFile: entry.toLowerCase() === node.entryPath.toLowerCase(),
        };
      }
    }

    const loaded = !isArchiveUri(uri) && OBJECT_ENTRY.exec(uri.path);

    if (loaded && isLoadedObjectPath(loaded[2])) {
      return { uri, sameFile: true };
    }

    const folder =
      (!isArchiveUri(uri) && vscode.workspace.getWorkspaceFolder(uri)?.uri) ||
      (given && vscode.Uri.file(given)) ||
      (vscode.workspace.workspaceFolders?.length === 1
        ? vscode.workspace.workspaceFolders[0].uri
        : (
            await vscode.window.showOpenDialog({
              canSelectFiles: false,
              canSelectFolders: true,
              openLabel: vscode.l10n.t('Write Here'),
              title: vscode.l10n.t('Folder of the mod to write {0} into', name),
            })
          )?.[0]);

    if (!folder) {
      return undefined;
    }
    if (isArchiveUri(uri)) {
      left.push(
        vscode.l10n.t('{0} is in a base game archive, which is never changed: {1} was written to {2} in {3}', original.name, name, chooseNewObjectEntryPath(undefined, name), folder.fsPath),
      );
    }
    return {
      uri: vscode.Uri.joinPath(
        folder,
        ...chooseNewObjectEntryPath(undefined, name).split('/'),
      ),
      sameFile: false,
    };
  };

  const create = async (request: NewObjectRequest): Promise<NewObjectResult | undefined> => {
    await index.whenReady();

    const original = await findTemplate(request.source);

    if (!original) {
      throw new Error(vscode.l10n.t('{0} is not defined anywhere indexed', request.source));
    }

    const left: string[] = [];
    const files = new Map<string, NewObjectFile>();
    const touch = (uri: vscode.Uri, change: NewObjectFile['change'] = 'change') => {
      if (!files.has(uri.toString())) {
        files.set(uri.toString(), { uri, change });
      }
    };
    const edit = new vscode.WorkspaceEdit();
    const additions = new Map<string, EntryAdditions>();
    const getAdditions = (uri: vscode.Uri) => {
      const key = uri.toString();
      const found = additions.get(key) ?? { uri, insertions: [], raw: [] };

      additions.set(key, found);
      return found;
    };
    const blocks: PlannedBlock[] = [
      request.mode === 'inherit'
        ? createInheritingObject(request.name, original.name)
        : copyObject(
            original.lines,
            original.block.startLine,
            original.block.endLine,
            request.name,
          ),
    ];

    if (request.commandSet) {
      const builder = (await findBuilders(request.source)).find(
        ({ set }) =>
          set.name.toLowerCase() === request.commandSet!.toLowerCase(),
      );

      if (!builder) {
        throw new Error(
          vscode.l10n.t('No button in {0} builds {1}', request.commandSet, request.source),
        );
      }

      const newButton = deriveButtonName(
        builder.button.name,
        request.source,
        request.name,
      );

      blocks.push(
        copyButton(
          builder.button.lines,
          builder.button.block.startLine,
          builder.button.block.endLine,
          newButton,
          request.name,
        ),
      );
      if (isEditable(archiveModel, builder.set.uri)) {
        const slot = planSlotLine(
          builder.set.lines.slice(
            builder.set.block.startLine,
            builder.set.block.endLine + 1,
          ),
          newButton,
        );
        const line = builder.set.block.startLine + slot.line;

        touch(builder.set.uri);
        if (isArchiveUri(builder.set.uri)) {
          getAdditions(builder.set.uri).insertions.push({
            line,
            lines: [slot.text],
          });
        } else {
          edit.insert(
            builder.set.uri,
            new vscode.Position(line, 0),
            `${slot.text}\n`,
          );
        }
      } else {
        left.push(
          vscode.l10n.t('add {0} to {1}, which is in a base game archive (Copy to Mod makes it editable)', newButton, builder.set.name),
        );
      }
    }

    const texts = [
      {
        from: undefined as string | undefined,
        to: formatDisplayLabel(request.name),
        text: request.text,
      },
      ...blocks.flatMap((block) =>
        block.labels.map((label) => ({
          from: label.from,
          to: label.to,
          text: index.findString(label.from)?.text ?? '',
        })),
      ),
    ].filter(
      (entry, at, all) =>
        !index.findString(entry.to) &&
        all.findIndex((other) => other.to === entry.to) === at,
    );
    const sourceLabel = original.lines
      .slice(original.block.startLine, original.block.endLine)
      .map((line) => tokenize(stripComment(line)))
      .find(
        (tokens) => tokens[0]?.text.toLowerCase() === 'displayname',
      )?.[1]?.text;

    const records = new Map<string, { uri: vscode.Uri; text: string[] }>();

    for (const entry of texts) {
      const table = index.findString(entry.from ?? sourceLabel ?? '');

      if (
        table &&
        isEditable(archiveModel, table.uri) &&
        /\.str$/i.test(table.uri.path)
      ) {
        const key = table.uri.toString();
        const record = records.get(key) ?? { uri: table.uri, text: [] };

        record.text.push(formatStrRecord(entry.to, entry.text, '\n'));
        records.set(key, record);
      } else {
        left.push(vscode.l10n.t('add {0} ("{1}") to your string table', entry.to, entry.text));
      }
    }
    for (const { uri, text } of records.values()) {
      touch(uri);
      if (isArchiveUri(uri)) {
        getAdditions(uri).raw.push(...text);
        continue;
      }
      if (request.dryRun) {
        continue;
      }

      const document = await vscode.workspace.openTextDocument(uri);
      const end = document.lineAt(document.lineCount - 1);

      edit.insert(uri, end.range.end, (end.text ? '\n' : '') + text.join(''));
    }

    const target = await chooseTarget(original, request.name, left, request.folder);

    if (!target) {
      return undefined;
    }
    if (request.dryRun) {
      const exists =
        target.sameFile ||
        (isArchiveUri(target.uri)
          ? !!archiveModel.getNode(target.uri)
          : await vscode.workspace.fs.stat(target.uri).then(
              () => true,
              () => false,
            ));

      touch(target.uri, exists ? 'change' : 'create');
      return { name: request.name, left, files: [...files.values()] };
    }

    const text = blocks.map((block) => block.lines.join('\n')).join('\n\n');

    if (isArchiveUri(target.uri)) {
      touch(target.uri, target.sameFile || archiveModel.getNode(target.uri) ? 'change' : 'create');
      getAdditions(target.uri).insertions.push(
        target.sameFile
          ? {
              line: original.block.endLine + 1,
              lines: ['', ...text.split('\n')],
            }
          : { lines: text.split('\n') },
      );
    } else if (target.sameFile) {
      touch(target.uri);
      const document = await vscode.workspace.openTextDocument(target.uri);

      edit.insert(
        target.uri,
        document.lineAt(original.block.endLine).range.end,
        `\n\n${text}`,
      );
    } else {
      let exists = true;

      try {
        await vscode.workspace.fs.stat(target.uri);
      } catch {
        exists = false;
      }
      touch(target.uri, exists ? 'change' : 'create');
      if (exists) {
        const document = await vscode.workspace.openTextDocument(target.uri);

        edit.insert(
          target.uri,
          document.lineAt(document.lineCount - 1).range.end,
          `\n\n${text}`,
        );
      } else {
        edit.createFile(target.uri, { overwrite: false, ignoreIfExists: true });
        edit.insert(target.uri, new vscode.Position(0, 0), `${text}\n`);
      }
    }

    const saves: { uri: vscode.Uri; text: string }[] = [];

    for (const { uri, insertions, raw } of additions.values()) {
      let before = '';

      try {
        before = await readEntryText(uri);
      } catch {
      }

      const eol = detectLineEnd(before);
      const inserted = insertions.length
        ? insertLines(before, insertions)
        : before;

      saves.push({
        uri,
        text: raw.length
          ? inserted +
            (inserted && !/\n$/.test(inserted) ? eol : '') +
            raw.join('').replace(/\r?\n/g, eol)
          : inserted,
      });
    }
    if (saves.length) {
      await saveEntryTexts(archiveModel, saves);
    }
    if (edit.size && !(await vscode.workspace.applyEdit(edit))) {
      throw new Error(vscode.l10n.t('{0} could not be written', request.name));
    }
    if (left.length && !request.quiet) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('{0} created. Left to do: {1}.', request.name, left.join('; ')),
      );
    }
    return { name: request.name, left, files: [...files.values()] };
  };

  return registerCommand(
    'bigfs.newObject',
    async (given?: NewObjectRequest) => {
      const request = given ?? (await askRequest());

      if (!request) {
        return undefined;
      }
      try {
        return await create(request);
      } catch (error) {
        if (request.quiet) {
          return { error: (error as Error).message };
        }
        void vscode.window.showErrorMessage((error as Error).message);
        return undefined;
      }
    },
  );
};
