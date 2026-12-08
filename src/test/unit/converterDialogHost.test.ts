import * as assert from 'assert';
import type { Uri } from 'vscode';
import type { ConverterReview, ToConverterDialog } from '../../core/converterDialog';
import type { ConverterDialogSpec } from '../../platform/webview/openConverterDialog';
import { requireWithVscode } from './requireWithVscode';

let receive: (message: unknown) => void = () => undefined;
let close: () => void = () => undefined;
let posted: ToConverterDialog[] = [];

const vscodeStub = {
  ViewColumn: { Active: -1 },
  Uri: { joinPath: (base: Uri, ...parts: string[]) => ({ path: [base.path, ...parts].join('/') }) },
  window: {
    createWebviewPanel: () => ({
      webview: {
        html: '',
        cspSource: 'vscode-webview:',
        asWebviewUri: (uri: Uri) => uri.path,
        postMessage: async (message: ToConverterDialog) => posted.push(message),
        onDidReceiveMessage: (listener: (message: unknown) => void) => {
          receive = listener;
        },
      },
      onDidDispose: (listener: () => void) => {
        close = listener;
      },
      dispose: () => close(),
    }),
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { openConverterDialog } = requireWithVscode(
  vscodeStub,
  () => require('../../platform/webview/openConverterDialog') as typeof import('../../platform/webview/openConverterDialog'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const createSpec = (spec: Partial<ConverterDialogSpec>): ConverterDialogSpec => ({
  title: 'Convert',
  heading: 'Convert',
  about: '',
  files: [],
  skipped: [],
  fields: [],
  values: { size: 1 },
  review: () => ({ errors: [], warnings: [], notes: [], hidden: [] }),
  convert: async () => 'Done',
  ...spec,
});

const getReviews = (): ConverterReview[] =>
  posted.flatMap((message) => (message.kind === 'review' ? [message.review] : []));

suite('converter dialog host', () => {
  setup(() => {
    posted = [];
  });

  test('values that are none, or a review that throws, come back as an error and convert nothing', async () => {
    const converted: unknown[] = [];

    await openConverterDialog(
      { path: '/extension' } as Uri,
      createSpec({
        review: ({ size }) => {
          if (size === 0) {
            throw new Error('No size');
          }
          return { errors: [], warnings: [], notes: [], hidden: [] };
        },
        convert: async (values) => {
          converted.push(values);
          return 'Done';
        },
      }),
    );

    receive({ kind: 'change', values: null });
    receive({ kind: 'convert', values: { size: { nested: true } } });
    receive({ kind: 'convert', values: { size: 0 } });
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepStrictEqual(
      getReviews().map(({ errors }) => errors),
      [['The dialog sent values that cannot be read'], ['The dialog sent values that cannot be read'], ['No size']],
    );
    assert.deepStrictEqual(converted, []);
  });

  test('closing the dialog while it converts releases the files only when the conversion has settled', async () => {
    let finish: (text: string) => void = () => undefined;
    let disposals = 0;

    await openConverterDialog(
      { path: '/extension' } as Uri,
      createSpec({
        convert: () => new Promise<string>((resolve) => (finish = resolve)),
        dispose: () => disposals++,
      }),
    );

    receive({ kind: 'convert', values: { size: 1 } });
    await new Promise((resolve) => setImmediate(resolve));
    close();
    assert.strictEqual(disposals, 0, 'the conversion still reads its files');
    finish('Done');
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(disposals, 1);
  });
});
