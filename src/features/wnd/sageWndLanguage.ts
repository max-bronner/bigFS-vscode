import * as vscode from 'vscode';
import { createKeyedDebouncer } from '../../core/debounce';
import { findOpenDocument } from '../../services/ini/workspaceText';
import { parseWnd, toBoxes } from '../../formats/wnd/wndLayout';
import type { WndBox, WndWindow } from '../../formats/wnd/wndLayout';
import {
  imageExtent,
  isRotated,
  mappedUv,
} from '../../formats/mappedImage/mappedImage';
import type { EntryLocator } from '../../services/entryLocator';
import { encodePng } from '../../node/png';
import {
  loadMappedTexture,
  readMappedImage,
} from '../../services/mappedImagePreview';
import type { GameLanguage } from '../../services/ini/gameLanguage';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type {
  FromWndPage,
  PreviewImage,
  ToWndPage,
} from '../../webview/wnd/protocol';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { createSingletonPanel } from '../../platform/webview/singletonPanel';
import { registerCommand } from '../../platform/commands';

export interface WndPreviewServices {
  index: SageIniIndex;
  gameLanguage?: GameLanguage;
  locator: EntryLocator;
}

interface ResolvedImage {
  image: PreviewImage;
  dataUri: string;
}

export const WND_LANGUAGE = 'sage-wnd';

const selector: vscode.DocumentSelector = { language: WND_LANGUAGE };

const WINDOW_TYPES = [
  'USER',
  'PUSHBUTTON',
  'RADIOBUTTON',
  'CHECKBOX',
  'VERTSLIDER',
  'HORZSLIDER',
  'SCROLLLISTBOX',
  'ENTRYFIELD',
  'STATICTEXT',
  'PROGRESSBAR',
  'COMBOBOX',
  'TABCONTROL',
  'COMMANDBUTTON',
];

const STATUS_FLAGS = [
  'ACTIVE',
  'TOGGLE',
  'DRAGABLE',
  'ENABLED',
  'HIDDEN',
  'ABOVE',
  'BELOW',
  'IMAGE',
  'TABSTOP',
  'NOINPUT',
  'NOFOCUS',
  'DESTROYED',
  'BORDER',
  'SMOOTH_TEXT',
  'ONE_LINE',
  'NO_FLUSH',
  'SEE_THRU',
  'RIGHT_CLICK',
  'WRAP_CENTERED',
  'CHECK_LIKE',
  'HOTKEY_TEXT',
  'USE_OVERLAY_STATES',
  'NOT_READY',
  'FLASHING',
  'ALWAYS_COLOR',
  'ON_MOUSE_DOWN',
];

const STYLE_FLAGS = [
  ...WINDOW_TYPES.filter((type) => type !== 'USER'),
  'USER',
  'MOUSETRACK',
];

const GADGET_DRAW_KEYS = [
  'LISTBOXENABLEDUPBUTTONDRAWDATA',
  'LISTBOXHILITEUPBUTTONDRAWDATA',
  'LISTBOXENABLEDDOWNBUTTONDRAWDATA',
  'LISTBOXHILITEDOWNBUTTONDRAWDATA',
  'LISTBOXENABLEDSLIDERDRAWDATA',
  'LISTBOXHILITESLIDERDRAWDATA',
  'SLIDERTHUMBENABLEDDRAWDATA',
  'SLIDERTHUMBHILITEDRAWDATA',
  'COMBOBOXDROPDOWNBUTTONENABLEDDRAWDATA',
  'COMBOBOXDROPDOWNBUTTONHILITEDRAWDATA',
  'COMBOBOXDROPDOWNBUTTONDISABLEDDRAWDATA',
  'COMBOBOXEDITBOXENABLEDDRAWDATA',
  'COMBOBOXEDITBOXHILITEDRAWDATA',
  'COMBOBOXLISTBOXENABLEDDRAWDATA',
  'COMBOBOXLISTBOXHILITEDRAWDATA',
];

const KEYS = [
  'WINDOWTYPE',
  'SCREENRECT',
  'NAME',
  'STATUS',
  'STYLE',
  'SYSTEMCALLBACK',
  'INPUTCALLBACK',
  'TOOLTIPCALLBACK',
  'DRAWCALLBACK',
  'FONT',
  'HEADERTEMPLATE',
  'TOOLTIPTEXT',
  'TOOLTIPDELAY',
  'TEXT',
  'TEXTCOLOR',
  'ENABLEDDRAWDATA',
  'DISABLEDDRAWDATA',
  'HILITEDRAWDATA',
  ...GADGET_DRAW_KEYS,
  'LISTBOXDATA',
  'COMBOBOXDATA',
  'RADIOBUTTONDATA',
  'SLIDERDATA',
  'TEXTENTRYDATA',
  'STATICTEXTDATA',
  'TABCONTROLDATA',
  'FILE_VERSION',
  'LAYOUTINIT',
  'LAYOUTUPDATE',
  'LAYOUTSHUTDOWN',
];

const BLOCK_KEYWORDS = [
  'WINDOW',
  'END',
  'CHILD',
  'ENDALLCHILDREN',
  'STARTLAYOUTBLOCK',
  'ENDLAYOUTBLOCK',
];

const toSymbols = (
  document: vscode.TextDocument,
  windows: WndWindow[],
): vscode.DocumentSymbol[] =>
  windows.map((window) => {
    const name = window.fields.find(
      (field) => field.key.toUpperCase() === 'NAME',
    );
    const type = window.fields.find(
      (field) => field.key.toUpperCase() === 'WINDOWTYPE',
    );
    const range = new vscode.Range(
      document.positionAt(window.start),
      document.positionAt(window.end),
    );
    const symbol = new vscode.DocumentSymbol(
      name ? name.value.replace(/^"|"$/g, '') : '(unnamed)',
      type?.value ?? '',
      vscode.SymbolKind.Object,
      range,
      new vscode.Range(range.start, document.positionAt(window.start + 6)),
    );

    symbol.children = toSymbols(document, window.children);

    return symbol;
  });

const toFoldingRanges = (
  document: vscode.TextDocument,
  windows: WndWindow[],
): vscode.FoldingRange[] =>
  windows.flatMap((window) => {
    const start = document.positionAt(window.start).line;
    const end = document.positionAt(window.end).line;

    return [
      ...(end > start ? [new vscode.FoldingRange(start, end)] : []),
      ...toFoldingRanges(document, window.children),
    ];
  });

const REFRESH_DELAY_MS = 250;

const createWndPreview = (
  extensionUri: vscode.Uri,
  document: vscode.TextDocument,
  services: WndPreviewServices | undefined,
  onClose: () => void,
) => {
  const images = new Map<string, Promise<ResolvedImage | null>>();
  const sent = new Set<string>();
  let version = 0;
  let live = document;

  const scripts = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
  const panel = createSingletonPanel<FromWndPage, ToWndPage>({
    viewType: 'bigfs.wndPreview',
    title: vscode.l10n.t('Layout: {0}', document.uri.path.slice(document.uri.path.lastIndexOf('/') + 1)),
    column: { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    options: { enableScripts: true, localResourceRoots: [scripts] },
    render: ({ webview }) => {
      webview.html = renderPreviewHtml(webview, scripts);
    },
    onMessage: async (message) => {
      if (message.kind === 'ready') {
        void update();
      } else if (message.kind === 'reveal') {
        const position = live.positionAt(message.offset);
        const editor = await vscode.window.showTextDocument(
          live,
          vscode.ViewColumn.One,
        );

        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(
          new vscode.Range(position, position),
          vscode.TextEditorRevealType.InCenter,
        );
      }
    },
    onDispose: onClose,
  });

  const resolveImage = (name: string): Promise<ResolvedImage | null> => {
    const key = name.toLowerCase();
    let cached = images.get(key);

    if (!cached) {
      cached = loadImage(name).catch(() => null);
      images.set(key, cached);
    }

    return cached;
  };

  const loadImage = async (name: string): Promise<ResolvedImage | null> => {
    const { index, locator } = services ?? {};
    const definition = index?.findDefinitions('MappedImage', name)[0];

    if (!locator || !definition) {
      return null;
    }

    const mapped = await readMappedImage(definition);
    const texture =
      mapped.texture &&
      (await loadMappedTexture(locator, mapped.texture, definition.uri));

    if (!mapped.texture || !texture) {
      return null;
    }

    return {
      image: {
        texture: mapped.texture.toLowerCase(),
        uv: mappedUv(mapped, [texture.width, texture.height]),
        rotated: isRotated(mapped),
        extent: imageExtent(mapped) ?? [texture.width, texture.height],
      },
      dataUri: `data:image/png;base64,${Buffer.from(encodePng(texture)).toString('base64')}`,
    };
  };

  const update = async (source: vscode.TextDocument = live): Promise<void> => {
    const current = ++version;

    live = source;
    const { index, gameLanguage } = services ?? {};

    await index?.whenReady().catch(() => undefined);
    await gameLanguage?.ensure();

    const boxes = toBoxes(parseWnd(source.getText()).windows, {
      text: (value) => index?.findString(value)?.text,
    });
    const names = new Set<string>();
    const collect = (list: WndBox[]) =>
      list.forEach((box) => {
        Object.values(box.looks).forEach((parts) =>
          parts.forEach((part) => part.image && names.add(part.image)),
        );
        collect(box.children);
      });

    collect(boxes);

    const found: Record<string, PreviewImage> = {};
    const textures: Record<string, string> = {};

    for (const name of names) {
      const resolved = await resolveImage(name);

      if (resolved) {
        found[name] = resolved.image;

        if (!sent.has(resolved.image.texture)) {
          textures[resolved.image.texture] = resolved.dataUri;
        }
      }
    }

    if (current !== version) {
      return;
    }

    Object.keys(textures).forEach((id) => sent.add(id));
    void panel.post({
      kind: 'layout',
      boxes,
      images: found,
      textures,
    });
  };

  return {
    show: () =>
      panel.show({ column: vscode.ViewColumn.Beside, preserveFocus: true }),
    update,
  };
};

const openWndPreviews = new Map<string, ReturnType<typeof createWndPreview>>();

const showWndPreview = (
  extensionUri: vscode.Uri,
  document: vscode.TextDocument,
  services?: WndPreviewServices,
): void => {
  const key = document.uri.toString();
  const preview =
    openWndPreviews.get(key) ??
    createWndPreview(extensionUri, document, services, () =>
      openWndPreviews.delete(key),
    );

  openWndPreviews.set(key, preview);
  preview.show();
};

const refreshWndPreview = (document: vscode.TextDocument): void => {
  void openWndPreviews.get(document.uri.toString())?.update(document);
};

export const renderPreviewHtml = (
  webview: vscode.Webview,
  scripts: vscode.Uri,
): string => {
  return renderWebviewPage({
    style: `
  body { margin: 0; padding: 8px; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  #bar { display: flex; gap: 12px; align-items: center; margin-bottom: 6px; }
  canvas { background: #1b1c1f; max-width: 100%; cursor: pointer; }
  .muted { opacity: 0.7; }
`,
    allow: { img: 'data:', script: webview.cspSource },
    scriptFiles: [
      webview.asWebviewUri(vscode.Uri.joinPath(scripts, 'wnd.js')).toString(),
    ],
    body: `<div id="bar"><label>${vscode.l10n.t('State')} <select id="state"><option value="enabled">${vscode.l10n.t('Enabled')}</option><option value="hilite">${vscode.l10n.t('Hilite')}</option><option value="disabled">${vscode.l10n.t('Disabled')}</option></select></label><label><input type="checkbox" id="checked"> ${vscode.l10n.t('Checked')}</label><label><input type="checkbox" id="outlines" checked> ${vscode.l10n.t('Outlines')}</label><label><input type="checkbox" id="hidden"> ${vscode.l10n.t('Show hidden')}</label><span id="status" class="muted"></span></div>
<canvas id="screen" width="800" height="600"></canvas>`,
  });
};

export const registerSageWndLanguage = (
  context: vscode.ExtensionContext,
  services?: WndPreviewServices,
): void => {
  const diagnostics = vscode.languages.createDiagnosticCollection(WND_LANGUAGE);
  const refresh = (document: vscode.TextDocument) => {
    if (document.languageId !== WND_LANGUAGE) {
      return;
    }

    diagnostics.set(
      document.uri,
      parseWnd(document.getText()).problems.map((problem) => {
        const diagnostic = new vscode.Diagnostic(
          new vscode.Range(
            document.positionAt(problem.start),
            document.positionAt(problem.end),
          ),
          problem.message,
          vscode.DiagnosticSeverity.Error,
        );

        diagnostic.source = 'bigFS';

        return diagnostic;
      }),
    );
    refreshWndPreview(document);
  };
  const refreshSoon = createKeyedDebouncer(
    refresh,
    REFRESH_DELAY_MS,
    (document: vscode.TextDocument) => document.uri.toString(),
  );

  vscode.workspace.textDocuments.forEach(refresh);

  context.subscriptions.push(
    diagnostics,
    { dispose: refreshSoon.dispose },
    ...(services?.gameLanguage
      ? [
          services.gameLanguage.onDidChange(() =>
            openWndPreviews.forEach((preview) => void preview.update()),
          ),
        ]
      : []),
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument((event) =>
      refreshSoon.schedule(event.document),
    ),
    vscode.workspace.onDidCloseTextDocument((document) => {
      refreshSoon.cancel(document.uri.toString());
      diagnostics.delete(document.uri);
    }),
    vscode.languages.registerDocumentSymbolProvider(selector, {
      provideDocumentSymbols: (document) =>
        toSymbols(document, parseWnd(document.getText()).windows),
    }),
    vscode.languages.registerFoldingRangeProvider(selector, {
      provideFoldingRanges: (document) =>
        toFoldingRanges(document, parseWnd(document.getText()).windows),
    }),
    vscode.languages.registerCompletionItemProvider(
      selector,
      {
        provideCompletionItems: (document, position) => {
          const before = document
            .lineAt(position.line)
            .text.slice(0, position.character);
          const assignment =
            /^\s*([A-Za-z_]+)\s*=\s*(?:[^;]*\+\s*)?[A-Z_]*$/.exec(before);
          const values = (list: string[], kind: vscode.CompletionItemKind) =>
            list.map((value) => new vscode.CompletionItem(value, kind));

          if (assignment) {
            switch (assignment[1].toUpperCase()) {
              case 'WINDOWTYPE':
                return values(
                  WINDOW_TYPES,
                  vscode.CompletionItemKind.EnumMember,
                );
              case 'STATUS':
                return values(
                  STATUS_FLAGS,
                  vscode.CompletionItemKind.EnumMember,
                );
              case 'STYLE':
                return values(
                  STYLE_FLAGS,
                  vscode.CompletionItemKind.EnumMember,
                );
              default:
                return [];
            }
          }

          if (/^\s*[A-Za-z_]*$/.test(before)) {
            return [
              ...KEYS.map((key) => {
                const item = new vscode.CompletionItem(
                  key,
                  vscode.CompletionItemKind.Field,
                );

                item.insertText = new vscode.SnippetString(`${key} = $0;`);

                return item;
              }),
              ...values(BLOCK_KEYWORDS, vscode.CompletionItemKind.Keyword),
            ];
          }

          return [];
        },
      },
      '=',
      '+',
      ' ',
    ),
    registerCommand('bigfs.showWndPreview', async (uri?: vscode.Uri) => {
      const document = uri
        ? findOpenDocument(uri)
        : vscode.window.activeTextEditor?.document;

      if (document) {
        showWndPreview(context.extensionUri, document, services);
      } else if (uri) {
        showWndPreview(
          context.extensionUri,
          await vscode.workspace.openTextDocument(uri),
          services,
        );
      }
    }),
  );
};
