import { DROP_CHUNK_BYTES } from './protocol';
import type { ConverterKind, FromConvertersPage, ToConvertersPage } from './protocol';
import { l10n } from '../../core/l10n';

type DropReply = Extract<ToConvertersPage, { kind: 'dropAck' | 'dropDone' | 'dropError' }>;

export interface DropSender {
  send(
    converter: ConverterKind,
    file: File,
    isStopped: () => boolean,
    onProgress: (fraction: number) => void,
  ): Promise<string | undefined>;
  receive(message: ToConvertersPage): void;
}

export const createDropSender = (post: (message: FromConvertersPage) => void): DropSender => {
  const waiting = new Map<number, { resolve(reply: DropReply): void; reject(error: Error): void }>();
  let nextId = 1;

  const ask = (message: Extract<FromConvertersPage, { id: number }>) =>
    new Promise<DropReply>((resolve, reject) => {
      waiting.set(message.id, { resolve, reject });
      post(message);
    });

  return {
    send: async (converter, file, isStopped, onProgress) => {
      const id = nextId++;

      try {
        await ask({ kind: 'dropBegin', id, converter, name: file.name, size: file.size });
        for (let offset = 0; offset < file.size; ) {
          if (isStopped()) {
            post({ kind: 'dropCancel', id });
            return undefined;
          }

          const bytes = new Uint8Array(await file.slice(offset, offset + DROP_CHUNK_BYTES).arrayBuffer());

          if (!bytes.length) {
            throw new Error(l10n.t('{0} changed while it was copied', file.name));
          }
          await ask({ kind: 'dropChunk', id, offset, bytes });
          offset += bytes.length;
          onProgress(offset / file.size);
        }

        const done = await ask({ kind: 'dropEnd', id });

        return done.kind === 'dropDone' ? done.uri : undefined;
      } catch (error) {
        post({ kind: 'dropCancel', id });
        throw error;
      }
    },
    receive: (message) => {
      if (message.kind !== 'dropAck' && message.kind !== 'dropDone' && message.kind !== 'dropError') {
        return;
      }

      const asked = waiting.get(message.id);

      waiting.delete(message.id);
      if (message.kind === 'dropError') {
        asked?.reject(new Error(message.message));
      } else {
        asked?.resolve(message);
      }
    },
  };
};
