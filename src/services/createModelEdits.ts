import { Disposable, l10n } from 'vscode';
import type { Uri } from 'vscode';

export interface ModelEditFile {
  uri: Uri;
  content: Uint8Array;
}

export interface ModelEditor {
  apply(model: Uri, files: readonly ModelEditFile[], label: string): Promise<void>;
  save(model: Uri): Promise<boolean>;
  find(model: Uri, name: string): { content: Uint8Array | undefined } | undefined;
}

export interface ModelEdits extends ModelEditor {
  provide(editor: ModelEditor): Disposable;
}

export const createModelEdits = (): ModelEdits => {
  let editor: ModelEditor | undefined;

  return {
    provide: (provided) => {
      editor = provided;
      return new Disposable(() => {
        if (editor === provided) {
          editor = undefined;
        }
      });
    },
    apply: (model, files, label) =>
      editor ? editor.apply(model, files, label) : Promise.reject(new Error(l10n.t('No editor of W3D models is registered'))),
    save: (model) => (editor ? editor.save(model) : Promise.resolve(false)),
    find: (model, name) => editor?.find(model, name),
  };
};
