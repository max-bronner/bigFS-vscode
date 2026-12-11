import type { RgbaImage } from '../../formats/texture/textureTools';
import { runTextureOperation } from '../../game/textureEditing/runTextureOperation';
import type { TextureOperation } from '../../game/textureEditing/runTextureOperation';

export interface OperationRequest {
  id: number;
  image: RgbaImage;
  operation: TextureOperation;
}

type OperationAnswer = { id: number; image: RgbaImage; error?: undefined } | { id: number; error: string };

export interface OperationRunner {
  run(image: RgbaImage, operation: TextureOperation): Promise<RgbaImage | undefined>;
  readonly isBusy: boolean;
}

const startWorker = async (source: string | undefined): Promise<Worker | undefined> => {
  if (!source) {
    return undefined;
  }
  try {
    const code = await (await fetch(source)).text();
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(url);

    const revoke = () => URL.revokeObjectURL(url);

    worker.addEventListener('message', revoke, { once: true });
    worker.addEventListener('error', revoke, { once: true });
    return worker;
  } catch {
    return undefined;
  }
};

export const createOperationRunner = (source: string | undefined): OperationRunner => {
  const starting = startWorker(source);
  let latest = 0;
  let running: { id: number; resolve(image: RgbaImage | undefined): void; reject(error: Error): void } | undefined;
  let waiting: { request: OperationRequest; resolve(image: RgbaImage | undefined): void; reject(error: Error): void } | undefined;

  const send = async (job: NonNullable<typeof waiting>) => {
    running = { id: job.request.id, resolve: job.resolve, reject: job.reject };
    const worker = await starting;

    if (worker) {
      worker.postMessage(job.request);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      finish({ id: job.request.id, image: runTextureOperation(job.request.image, job.request.operation) });
    } catch (error) {
      finish({ id: job.request.id, error: error instanceof Error ? error.message : String(error) });
    }
  };
  const finish = (answer: OperationAnswer) => {
    const done = running;

    running = undefined;
    if (done?.id === answer.id) {
      if (answer.error !== undefined) {
        done.reject(new Error(answer.error));
      } else {
        done.resolve(answer.id === latest ? answer.image : undefined);
      }
    }
    if (waiting) {
      const next = waiting;

      waiting = undefined;
      void send(next);
    }
  };

  void starting.then((worker) => worker?.addEventListener('message', ({ data }: MessageEvent<OperationAnswer>) => finish(data)));
  return {
    get isBusy() {
      return running !== undefined || waiting !== undefined;
    },
    run(image, operation) {
      const id = ++latest;

      return new Promise((resolve, reject) => {
        waiting?.resolve(undefined);
        waiting = { request: { id, image, operation }, resolve, reject };
        if (!running) {
          const next = waiting;

          waiting = undefined;
          void send(next);
        }
      });
    },
  };
};
