import { collectClip } from '../../formats/apt/aptClip';
import type { AptClip, ClipSource } from '../../formats/apt/aptClip';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { pasteBlock, pasteClip } from '../../formats/apt/writer/pasteClip';
import type { Pasted } from '../../formats/apt/writer/pasteClip';
import type { AptDocument } from './aptDocument';
import type { RecordChange, ScriptSite } from './aptDocumentEdits';
import { l10n } from '../../core/l10n';

export interface ClipboardState {
  items: number;
  script?: number;
}

export interface AptClipboard {
  describe(): ClipboardState;
  subscribe(listener: () => void): () => void;
  copyItems(document: AptDocument, timeline: number, frame: number, depths: number[]): Promise<void>;
  pasteItems(record: RecordChange, document: AptDocument, timeline: number, frame: number): Promise<Pasted>;
  copyScript(document: AptDocument, block: number, events: number): void;
  pasteScript(record: RecordChange, document: AptDocument, site: ScriptSite): Promise<void>;
}

const snapshotOf = (document: AptDocument): ClipSource => {
  const { apt, constBytes } = document.snapshot();

  return { name: document.name, apt, constBytes };
};

export const createAptClipboard = (): AptClipboard => {
  let items: { from: string; clip: AptClip } | undefined;
  let script: (ClipSource & { block: number; events: number }) | undefined;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  return {
    describe: () => ({ items: items?.clip.instances.length ?? 0, ...(script && { script: script.events }) }),

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async copyItems(document, timeline, frame, depths) {
      const clip = await collectClip(snapshotOf(document), timeline, frame, depths, (path) => document.readBeside(path));

      items = { from: document.uri.toString(), clip };
      changed();
    },

    pasteItems(record, document, timeline, frame) {
      const copied = items;

      if (!copied) {
        return Promise.reject(new Error(l10n.t('Nothing is copied')));
      }
      return record(document, l10n.t('paste'), async () => {
        const pasted = await pasteClip(
          {
            image: document.image,
            movieOffset: document.constFile.movieOffset,
            name: document.name,
            consts: document.constFile.items,
            read: (path) => document.readBeside(path),
            isSource: document.uri.toString() === copied.from,
          },
          copied.clip,
          timeline,
          frame,
        );

        pasted.files.forEach((bytes, path) => document.files.set(path, bytes));
        document.addConstItems(pasted.addedConsts);
        return pasted;
      });
    },

    copyScript(document, block, events) {
      script = { ...snapshotOf(document), block, events };
      changed();
    },

    pasteScript(record, document, site) {
      const copied = script;

      if (!copied) {
        return Promise.reject(new Error(l10n.t('No script is copied')));
      }
      return record(document, l10n.t('paste script'), async () => {
        const { start, addedConsts } = pasteBlock(
          { image: document.image, consts: document.constFile.items },
          copied,
          copied.block,
        );
        const edit: AptEdit =
          site.kind === 'frame'
            ? { kind: 'addFrameScript', timeline: site.timeline, frame: site.frame, block: start }
            : site.kind === 'button'
              ? { kind: 'addButtonAction', id: site.id, condition: site.condition, block: start }
              : { kind: 'addClipAction', offset: site.offset, events: site.events, block: start };

        applyAptEdit(document.image, document.constFile.movieOffset, edit);
        document.addConstItems(addedConsts);
      });
    },
  };
};
