import { EventEmitter, Uri } from 'vscode';
import type { CustomDocument, Event } from 'vscode';
import { createFileEditHistory } from '../../core/createFileEditHistory';
import type { EditedFile, EditStep, FileEditHistory } from '../../core/createFileEditHistory';
import { getFileName } from '../../core/paths';

export const MAX_KEPT_STEPS = 32;
export const MAX_KEPT_BYTES = 256 * 1024 * 1024;

const waitTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export class PreviewDocument implements CustomDocument {
  private readonly changeEmitter = new EventEmitter<void>();
  private readonly disposeEmitter = new EventEmitter<void>();
  private saving: Promise<void> | undefined;
  public readonly onDidChange: Event<void> = this.changeEmitter.event;
  public readonly history: FileEditHistory;

  public constructor(
    public readonly uri: Uri,
    restored: readonly EditedFile[] = [],
  ) {
    this.history = createFileEditHistory(restored, { maxSteps: MAX_KEPT_STEPS, maxBytes: MAX_KEPT_BYTES });
  }

  public findByName(name: string): EditedFile | undefined {
    const wanted = name.toLowerCase();

    return this.history.list().find((file) => getFileName(Uri.parse(file.key).path).toLowerCase() === wanted);
  }

  public findOwn(): EditedFile | undefined {
    return this.history.find(this.uri.toString());
  }

  public listOtherUnsaved(): EditedFile[] {
    return this.history.listUnsaved().filter((file) => file.key !== this.uri.toString());
  }

  public record(files: readonly EditedFile[], readSaved: (key: string) => Uint8Array | undefined): EditStep {
    const step = this.history.record(files, readSaved);

    this.changed();
    return step;
  }

  public undo(step: EditStep): void {
    this.history.undo(step);
    this.changed();
  }

  public redo(step: EditStep): void {
    this.history.redo(step);
    this.changed();
  }

  public async save(write: (files: EditedFile[]) => Promise<readonly EditedFile[]>): Promise<void> {
    const run = (async () => {
      const files = this.history.listUnsaved();

      if (files.length) {
        this.history.markSaved(await write(files));
      }
    })();

    this.saving = run;
    try {
      await run;
    } finally {
      if (this.saving === run) {
        this.saving = undefined;
      }
    }
  }

  public async whenSaved(): Promise<void> {
    while (this.saving) {
      await this.saving.catch(() => undefined);
      await waitTurn();
    }
  }

  public revert(): void {
    this.history.clear();
    this.changed();
  }

  public changed(): void {
    this.changeEmitter.fire();
  }

  public readonly onDidDispose: Event<void> = this.disposeEmitter.event;

  public dispose(): void {
    this.disposeEmitter.fire();
    this.disposeEmitter.dispose();
    this.changeEmitter.dispose();
  }
}

export const findHeldElsewhere = (
  document: PreviewDocument,
  documents: Iterable<PreviewDocument>,
  keys: readonly string[],
): { document: PreviewDocument; key: string } | undefined => {
  for (const other of documents) {
    const held = other === document ? undefined : other.history.listUnsaved().find((file) => keys.includes(file.key));

    if (held) {
      return { document: other, key: held.key };
    }
  }
  return undefined;
};
