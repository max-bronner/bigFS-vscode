import * as vscode from 'vscode';
import { createReview } from '../../core/converterDialog';
import type {
  ConverterDialogContent,
  ConverterReview,
  ConverterValues,
  DialogImage,
  FromConverterDialog,
  ToConverterDialog,
} from '../../core/converterDialog';
import { describeError } from '../../core/errors';
import { getPageBundleFolder, getPageBundleOptions } from './pageBundle';
import { renderWebviewPage } from './webviewPage';

const MAX_DECODED_SIDE = 8192;

export interface ConversionRun {
  log(text: string, isError?: boolean): void;
  progress(text: string, fraction?: number): void;
  isCancelled(): boolean;
  decodeImage(bytes: Uint8Array): Promise<DialogImage>;
  compare(name: string, before: DialogImage, after: DialogImage): void;
}

export interface ConverterDialogSpec extends Omit<ConverterDialogContent, 'review'> {
  title: string;
  review(values: ConverterValues): ConverterReview;
  convert(values: ConverterValues, run: ConversionRun): Promise<string>;
  dispose?(): void;
}

const STYLE = `
  body { max-width: 760px; padding: 8px 20px 24px; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  h2 { margin: 8px 0 4px; font-size: 1.3em; font-weight: 600; }
  h3 { margin: 18px 0 6px; font-size: 1em; font-weight: 600; }
  .about { margin: 0 0 8px; opacity: 0.85; }
  .files { margin: 0; padding: 0; list-style: none; max-height: 12em; overflow: auto; border: 1px solid var(--vscode-panel-border, #8884); }
  .files li { padding: 3px 8px; display: flex; gap: 12px; }
  .files li:nth-child(odd) { background: var(--vscode-list-hoverBackground, #8881); }
  .files .detail { opacity: 0.75; margin-left: auto; white-space: nowrap; }
  .skipped { margin: 6px 0 0; opacity: 0.8; }
  .field { display: grid; grid-template-columns: 11em minmax(0, 26em); align-items: center; gap: 8px; margin: 6px 0; }
  .field .control { display: flex; align-items: center; gap: 6px; }
  .field .unit { opacity: 0.75; }
  .field.checkbox { grid-template-columns: auto 1fr; }
  select, input[type=number] { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); padding: 3px 4px; font: inherit; }
  input[type=number] { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border-color: var(--vscode-input-border, transparent); width: 8em; }
  .messages { margin: 14px 0 0; }
  .message { padding: 6px 10px; margin: 4px 0; border-left: 3px solid; }
  .message.error { border-color: var(--vscode-errorForeground); background: var(--vscode-inputValidation-errorBackground, #f003); }
  .message.warning { border-color: var(--vscode-editorWarning-foreground, #cca700); background: var(--vscode-inputValidation-warningBackground, #cca70022); }
  .message.note { border-color: var(--vscode-textLink-foreground, #3794ff); opacity: 0.9; }
  .actions { display: flex; gap: 8px; margin-top: 16px; }
  button { padding: 4px 14px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; font: inherit; }
  button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button:disabled { opacity: 0.5; cursor: default; }
  .progress { margin-top: 14px; }
  .progress progress { width: 100%; }
  .log { margin-top: 8px; font-size: 0.95em; }
  .log div { padding: 1px 0; }
  .log .error { color: var(--vscode-errorForeground); }
  .done { margin-top: 8px; font-weight: 600; }
  .compare { margin-top: 18px; }
  .compare-box { width: fit-content; max-width: 100%; max-height: 70vh; overflow: auto; border: 1px solid var(--vscode-panel-border, #8884); background: repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0 / 16px 16px; }
  .compare-view { position: relative; line-height: 0; }
  .compare-view canvas { position: absolute; image-rendering: pixelated; left: 0; top: 0; width: 100%; height: 100%; }
  .compare-line { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--vscode-focusBorder, #3794ff); pointer-events: none; }
  .compare-controls { display: flex; gap: 10px; align-items: center; margin-top: 6px; }
  .compare-controls input[type=range] { flex: 1; }
  .compare-controls .label { opacity: 0.85; white-space: nowrap; }
  [hidden] { display: none !important; }
`;

const isConverterValues = (values: unknown): values is ConverterValues =>
  typeof values === 'object' &&
  values !== null &&
  !Array.isArray(values) &&
  Object.values(values).every((value) => ['string', 'number', 'boolean'].includes(typeof value));

export const renderConverterDialogPage = (extensionUri: vscode.Uri, webview: vscode.Webview): string =>
  renderWebviewPage({
    style: STYLE,
    body: '',
    ...getPageBundleOptions(extensionUri, webview, 'converterDialog'),
  });

const runConverter = async (
  spec: ConverterDialogSpec,
  given: ConverterValues,
): Promise<void> => {
  const values = { ...spec.values, ...given };
  const { errors } = spec.review(values);
  const failures: string[] = [...errors];

  try {
    if (!errors.length) {
      await spec.convert(values, {
        log: (text, isError) => isError && failures.push(text),
        progress: () => undefined,
        isCancelled: () => false,
        decodeImage: () => Promise.reject(new Error(vscode.l10n.t('Only the dialog decodes this kind of image'))),
        compare: () => undefined,
      });
    }
  } finally {
    spec.dispose?.();
  }
  if (failures.length) {
    throw new Error(failures.join('\n'));
  }
};

export const openConverterDialog = async (
  extensionUri: vscode.Uri,
  spec: ConverterDialogSpec,
  values?: ConverterValues,
): Promise<void> => {
  if (values) {
    await runConverter(spec, values);
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    'bigfs.converterDialog',
    spec.title,
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [getPageBundleFolder(extensionUri)],
    },
  );
  const decoding = new Map<
    number,
    { resolve(image: DialogImage): void; reject(error: Error): void }
  >();
  let nextId = 1;
  let isRunning = false;
  let isCancelled = false;
  let isClosed = false;

  const post = (message: ToConverterDialog) => {
    if (!isClosed) {
      void panel.webview.postMessage(message);
    }
  };
  const copyImage = ({ width, height, pixels }: DialogImage): DialogImage => ({ width, height, pixels: new Uint8Array(pixels) });
  const run: ConversionRun = {
    log: (text, isError) => post({ kind: 'log', text, isError }),
    progress: (text, fraction) => post({ kind: 'progress', text, fraction }),
    isCancelled: () => isCancelled || isClosed,
    decodeImage: (bytes) =>
      new Promise((resolve, reject) => {
        if (isClosed) {
          reject(new Error(vscode.l10n.t('The dialog was closed')));
          return;
        }

        const id = nextId++;

        decoding.set(id, { resolve, reject });
        post({ kind: 'decode', id, bytes: new Uint8Array(bytes) });
      }),
    compare: (name, before, after) => post({ kind: 'compare', name, before: copyImage(before), after: copyImage(after) }),
  };

  const review = (values: unknown): ConverterReview => {
    try {
      if (isConverterValues(values)) {
        return spec.review(values);
      }
    } catch (error) {
      return { ...createReview(), errors: [describeError(error)] };
    }
    return { ...createReview(), errors: [vscode.l10n.t('The dialog sent values that cannot be read')] };
  };

  const convert = async (values: unknown) => {
    const reviewed = review(values);

    if (reviewed.errors.length || isRunning || !isConverterValues(values)) {
      post({ kind: 'review', review: reviewed });
      return;
    }
    isRunning = true;
    isCancelled = false;
    post({ kind: 'started' });

    let text: string;

    try {
      text = await spec.convert(values, run);
    } catch (error) {
      run.log(describeError(error), true);
      text = vscode.l10n.t('Stopped by an error');
    }
    isRunning = false;
    post({ kind: 'finished', text: isCancelled ? vscode.l10n.t('Cancelled') : text });
    if (isClosed) {
      spec.dispose?.();
    }
  };

  panel.webview.onDidReceiveMessage((message: FromConverterDialog) => {
    switch (message.kind) {
      case 'ready':
        post({
          kind: 'show',
          heading: spec.heading,
          about: spec.about,
          files: spec.files,
          skipped: spec.skipped,
          fields: spec.fields,
          values: spec.values,
          review: review(spec.values),
        });
        break;
      case 'change':
        post({ kind: 'review', review: review(message.values) });
        break;
      case 'convert':
        void convert(message.values);
        break;
      case 'cancel':
        if (isRunning) {
          isCancelled = true;
        } else {
          panel.dispose();
        }
        break;
      case 'decoded': {
        const waiting = decoding.get(message.id);
        const width = Number(message.width);
        const height = Number(message.height);
        const pixels = new Uint8Array(message.pixels);

        decoding.delete(message.id);
        if (
          !Number.isInteger(width) ||
          !Number.isInteger(height) ||
          width < 1 ||
          height < 1 ||
          width > MAX_DECODED_SIDE ||
          height > MAX_DECODED_SIDE ||
          pixels.length !== width * height * 4
        ) {
          waiting?.reject(new Error(vscode.l10n.t('The page sent an image that does not hold together')));
        } else {
          waiting?.resolve({ width, height, pixels });
        }
        break;
      }
      case 'decodeFailed':
        decoding.get(message.id)?.reject(new Error(vscode.l10n.t('Cannot read it as an image: {0}', message.message)));
        decoding.delete(message.id);
        break;
    }
  });
  panel.onDidDispose(() => {
    isClosed = true;
    for (const waiting of decoding.values()) {
      waiting.reject(new Error(vscode.l10n.t('The dialog was closed')));
    }
    decoding.clear();
    if (!isRunning) {
      spec.dispose?.();
    }
  });
  panel.webview.html = renderConverterDialogPage(extensionUri, panel.webview);
};
