import * as assert from 'assert';
import { requireWithVscode } from './requireWithVscode';

const TEXT = `ParticleSystem Mist
  Lifetime = 20 30
End`;

const noEvent = () => ({ dispose: () => undefined });
const uri = { toString: () => 'file:/mist.ini' };
const posted: { kind: string; message?: string }[] = [];
const edits: string[][] = [];
let acceptsEdits = false;
let runPreview: (...args: unknown[]) => unknown = () => undefined;

const vscodeStub = {
  ViewColumn: { One: 1, Beside: -2 },
  Uri: { joinPath: (...parts: unknown[]) => ({ toString: () => parts.join('/') }) },
  Range: class {},
  WorkspaceEdit: class {
    public readonly texts: string[] = [];
    public replace(_uri: unknown, _range: unknown, text: string): void {
      this.texts.push(text);
    }
  },
  commands: {
    registerCommand: (_id: string, handler: (...args: unknown[]) => unknown) => {
      runPreview = handler;
      return noEvent();
    },
  },
  languages: { registerCodeLensProvider: noEvent },
  window: {
    showErrorMessage: () => undefined,
    createWebviewPanel: () => ({
      webview: {
        cspSource: '',
        asWebviewUri: (given: unknown) => given,
        postMessage: (message: { kind: string }) => {
          posted.push(message);
          return Promise.resolve(true);
        },
        onDidReceiveMessage: noEvent,
      },
      reveal: () => undefined,
      onDidDispose: noEvent,
    }),
  },
  workspace: {
    textDocuments: [{ uri, getText: () => TEXT }],
    onDidChangeTextDocument: noEvent,
    applyEdit: (edit: { texts: string[] }) => {
      edits.push(edit.texts);
      return Promise.resolve(acceptsEdits);
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { registerParticlePreview } = requireWithVscode(
  vscodeStub,
  () => require('../../features/particles/particlePreview') as typeof import('../../features/particles/particlePreview'),
);
const { findParticleDefinitions } = require('../../formats/particles/particleDefinitions') as typeof import('../../formats/particles/particleDefinitions');
const { findNumericFields } = require('../../formats/particles/particleValueEdits') as typeof import('../../formats/particles/particleValueEdits');
/* eslint-enable @typescript-eslint/no-require-imports */

interface Preview {
  receive(message: Record<string, unknown>): Promise<void>;
  settled(): Promise<void>;
}

suite('Particle preview: Apply to INI', () => {
  test('values an edit could not write are kept and said to be unwritten, and are written by the next Apply', async () => {
    const memento = { get: () => undefined, update: () => Promise.resolve(), keys: () => [] };
    const index = { whenReady: () => Promise.resolve(), getNames: () => [], findDefinitions: () => [] };

    registerParticlePreview(
      { extensionUri: uri, globalState: memento } as never,
      [],
      index as never,
      undefined,
    );

    const preview = (await runPreview(uri, 'Mist')) as Preview;
    const [lifetime] = findNumericFields(findParticleDefinitions(TEXT)[0]);

    await preview.receive({ kind: 'set', id: lifetime.id, value: 25 });
    await preview.settled();
    await preview.receive({ kind: 'apply' });

    assert.ok(posted.some((message) => message.kind === 'notice' && /nothing was written/.test(message.message ?? '')));

    acceptsEdits = true;
    await preview.receive({ kind: 'apply' });

    assert.deepStrictEqual(edits, [['25'], ['25']]);
  });
});
