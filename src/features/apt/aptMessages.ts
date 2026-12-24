import { answerSoundRequest } from '../../platform/webview/answerSoundRequest';
import * as vscode from 'vscode';
import { decompileBlock } from '../../formats/apt/aptScript';
import { areRunsWellFormed, fitRunTo } from '../../formats/apt/aptGeometry';
import type { RuRun } from '../../formats/apt/aptGeometry';
import type { ToolBox } from '../../core/toolRegistry';
import type { WriteTargetStore } from '../../services/archives/writeTargets';
import type { EntryLocator } from '../../services/entryLocator';
import type { FromPage, ToPage } from '../../webview/apt/protocol';
import { describeError } from '../../core/errors';
import { SUGGESTION_KINDS } from '../../game/apt/suggestionKinds';
import { composeEffectiveObject } from '../../services/ini/effectiveObject';
import { readInstalledHeroSystem } from '../../services/ini/readInstalledHeroSystem';
import { readWorkspaceText } from '../../services/ini/workspaceText';
import { addPicture } from './aptAdd';
import type { AptClipboard } from './aptClipboard';
import type { AptDocument } from './aptDocument';
import {
  addScript,
  editDocument,
  editScript,
  removeCharacter,
} from './aptDocumentEdits';
import type { RecordChange } from './aptDocumentEdits';
import { keepEngineAnswers } from './aptEngineAnswers';
import type { AptLibrary } from './aptLibrary';
import type { AptMovieCatalogue } from './aptMovieCatalogue';
import { createText } from './aptCreateText';
import type { AptExports } from './aptExports';
import { resolveMappedImages } from './aptMappedImages';
import type { AptGameServices, AptMovieImports } from './aptMovieImports';
import type { AptSelections } from './aptSelections';
import type { AptScripts } from './aptScripts';
import type { AptSymbolCopies } from './aptSymbolCopy';
import { resolveRenderObject } from './aptRenderObjects';
import { resolveSuggestions } from './aptSuggestions';
import { APT_VIEW_TYPE } from './viewTypes';

export interface AptPageSession {
  document: AptDocument;
  post(message: ToPage): Thenable<boolean>;
  sentTextures: Set<string>;
  sentMovies: Map<string, string>;
  record: RecordChange;
  ready(): Promise<void>;
  imports: AptMovieImports;
  library: AptLibrary;
  catalogue: AptMovieCatalogue;
  clipboard: AptClipboard;
  symbolCopies: AptSymbolCopies;
  movieExports: AptExports;
  selections: AptSelections;
  game: AptGameServices;
  targets: WriteTargetStore;
  redrawAll(): Promise<void>;
  locator: EntryLocator;
  tools: ToolBox;
  scriptTabs: AptScripts;
}

type PageMessage<K extends FromPage['kind']> = Extract<FromPage, { kind: K }>;

const HANDLERS: {
  [K in FromPage['kind']]: (
    message: PageMessage<K>,
    page: AptPageSession,
  ) => Promise<void>;
} = {
  ready: (_, page) => page.ready(),

  engineAnswers: (message, { document, game }) =>
    keepEngineAnswers(game.state, document.name, message.values),

  keepSettings: (message, { game }) => Promise.resolve(game.settings.keep(message.settings)),

  async script(message, { document, post }) {
    const block = Number(message.block);
    let script;

    try {
      script = decompileBlock(
        document.image.bytes,
        block,
        document.constFile.items,
      );
    } catch (error) {
      script = {
        text: vscode.l10n.t('Cannot decode: {0}', describeError(error)),
        mode: 'listing' as const,
      };
    }

    await post({ kind: 'script', block, ...script });
  },

  async edit(message, { document, post, record }) {
    const result = await editDocument(record, document, message.edit);

    if (result.depths) {
      await post({ kind: 'selectDepths', depths: result.depths });
    } else if (result.character !== undefined) {
      await post({ kind: 'select', character: result.character });
    }
  },

  async copyItems(message, { document, clipboard, record }) {
    const timeline = Number(message.timeline);
    const frame = Number(message.frame);
    const depths = message.depths.map(Number);

    await clipboard.copyItems(document, timeline, frame, depths);
    if (message.cut) {
      await editDocument(record, document, { kind: 'removeInstances', timeline, frame, depths });
    }
  },

  async pasteItems(message, { document, post, clipboard, record }) {
    const { depths, notes } = await clipboard.pasteItems(record, document, Number(message.timeline), Number(message.frame));

    await post({ kind: 'selectDepths', depths });
    if (notes.length) {
      await post({ kind: 'notice', message: notes.join(' · ') });
    }
  },

  async copySymbol(message, { document, post, symbolCopies }) {
    const { items } = message;
    const result = await symbolCopies.copy(document, {
      mode: message.mode === 'parts' ? 'parts' : 'symbol',
      character: items ? undefined : Number(message.character),
      items: items && {
        timeline: Number(items.timeline),
        frame: Number(items.frame),
        depths: items.depths.map(Number),
        offset: [Number(items.offset[0]), Number(items.offset[1])],
      },
    });

    await post(result.depths ? { kind: 'selectDepths', depths: result.depths } : { kind: 'select', character: result.character! });
    if (result.notes.length) {
      await post({ kind: 'notice', message: [...new Set(result.notes)].join(' · ') });
    }
  },

  async copyScript(message, { document, clipboard }) {
    clipboard.copyScript(document, Number(message.block), Number(message.events));
  },

  async pasteScript(message, { document, clipboard, record }) {
    await clipboard.pasteScript(record, document, message.to);
  },

  async scriptEdit(message, { document, post, record }) {
    const block = await editScript(
      record,
      document,
      Number(message.block),
      String(message.text),
    );

    await post({
      kind: 'scriptSaved',
      block,
      previous: Number(message.block),
    });
  },

  async constEdit(message, { document, record }) {
    await record(document, 'constant', async () =>
      document.changeConstItem(message.change),
    );
  },

  async removeCharacter(message, { document, record }) {
    await removeCharacter(record, document, Number(message.id));
  },

  async manageMovie(message, { document }) {
    await vscode.commands.executeCommand(
      message.action === 'rename'
        ? 'bigfs.renameAptMovie'
        : 'bigfs.deleteAptMovie',
      document.uri,
    );
  },

  async openScript(message, { document, scriptTabs }) {
    await scriptTabs.open(
      document,
      Number(message.block),
      String(message.label),
    );
  },

  async addScript(message, { document, record, scriptTabs }) {
    const block = await addScript(record, document, message.to);

    await scriptTabs.open(document, block, String(message.label));
  },

  async geometry(message, { document, record }) {
    if (!areRunsWellFormed(message.runs)) {
      throw new Error(vscode.l10n.t('The geometry is not well formed'));
    }
    await record(document, 'geometry', async () =>
      document.setGeometry(Number(message.shape), message.runs),
    );
  },

  async importTexture(message, { document, record }) {
    const pixels = new Uint8Array(message.pixels);

    await record(document, vscode.l10n.t('import texture'), async () => {
      const image = await document.addTexture(
        Number(message.width),
        Number(message.height),
        pixels,
      );

      if (message.assign && areRunsWellFormed(message.assign.runs)) {
        const runs: RuRun[] = message.assign.runs;
        const run = runs[Number(message.assign.run)];

        if (run && run.style.kind !== 'line') {
          runs[Number(message.assign.run)] = fitRunTo(run, image, [
            0,
            0,
            Number(message.width),
            Number(message.height),
          ]);
        }
        document.setGeometry(Number(message.assign.shape), runs);
      }
      return image;
    });
  },

  async addPicture(message, { document, record }) {
    await addPicture(record, document, message.picture, message.at);
  },

  async addFromMovie(message, { document, movieExports }) {
    await movieExports.addFromMovie(document, {
      movie: String(message.movie),
      character: Number(message.character),
      name: String(message.name),
      at: message.at,
    });
  },

  async createText(message, { document, game, targets, redrawAll }) {
    if (await createText({ ...game, targets }, document, String(message.key), String(message.text))) {
      await redrawAll();
    }
  },

  async loadMovie(message, { document, post, imports, sentTextures, sentMovies }) {
    await post(
      await imports.buildLoadedMovieMessage(
        String(message.name),
        sentTextures,
        sentMovies,
        document.uri,
      ),
    );
  },

  async mappedImages(message, { document, post, game, locator, sentTextures }) {
    const names = Array.isArray(message.names)
      ? message.names.filter((n: unknown) => typeof n === 'string')
      : [];

    await post({
      kind: 'mappedImages',
      ...(await resolveMappedImages(
        names,
        game.index,
        locator,
        sentTextures,
        document.uri,
      )),
    });
  },

  async suggestions(message, { post, game, locator }) {
    const field = message.field;

    if (!SUGGESTION_KINDS.includes(field)) {
      return;
    }
    await game.index.whenReady();
    await post({
      kind: 'suggestions',
      field,
      options: await resolveSuggestions(field, {
        index: game.index,
        read: readWorkspaceText,
        readHeroSystem: () => readInstalledHeroSystem(locator, game.documents),
        composeObject: (uri, line) =>
          composeEffectiveObject(game.documents, game.index, uri, line),
      }),
    });
  },

  async renderObject(message, { document, post, locator, tools }) {
    await post({
      kind: 'renderObject',
      ...(await resolveRenderObject(
        String(message.name),
        (fileName) => locator.read(fileName, document.uri),
        tools,
      )),
    });
  },

  async playSound(message, { document, post }) {
    await answerSoundRequest(message, document.uri, post);
  },

  async movieList(_, { document, post, catalogue }) {
    await post({ kind: 'movieList', names: await catalogue.listMovies(document.uri) });
  },

  async movieExports(message, { document, post, catalogue }) {
    const name = String(message.name);

    await post({ kind: 'movieExports', name, exports: await catalogue.listExports(name, document.uri) });
  },

  async usedBy(message, { document, post, catalogue }) {
    const movie = String(message.movie);
    const name = String(message.name);

    await post({ kind: 'usedBy', movie, name, importers: await catalogue.findImporters(movie, name, document.uri) });
  },

  async scriptTexts(_, { document, post }) {
    await post({ kind: 'scriptTexts', blocks: document.readScriptTexts() });
  },

  async openMovie(message, { document, library, selections }) {
    const location = await library.locate(String(message.name), document.uri);

    if (!location) {
      throw new Error(vscode.l10n.t('No install holds {0}.apt', String(message.name)));
    }

    const uri = location.uri.toString();

    if (typeof message.character === 'number') {
      await selections.request(uri, message.character, message.place);
    }
    await vscode.commands.executeCommand(
      'vscode.openWith',
      location.uri,
      APT_VIEW_TYPE,
    );
  },

  async openGeometry(message, { document }) {
    const relative = `${document.name}_geometry/${Number(message.geometry)}.ru`;

    await vscode.commands.executeCommand(
      'vscode.open',
      vscode.Uri.joinPath(document.uri, '..', relative),
    );
  },
};

export const dispatchPageMessage = async (
  message: unknown,
  page: AptPageSession,
): Promise<void> => {
  const kind = (message as { kind?: unknown } | null | undefined)?.kind;

  if (typeof kind !== 'string' || !Object.hasOwn(HANDLERS, kind)) {
    return;
  }

  const handle = HANDLERS[kind as FromPage['kind']] as (
    message: FromPage,
    page: AptPageSession,
  ) => Promise<void>;

  try {
    await handle(message as FromPage, page);
  } catch (error) {
    await page.post({ kind: 'notice', message: describeError(error) });

    if (kind === 'ready') {
      await page.post({ kind: 'error', message: describeError(error) });
    }
  }
};
