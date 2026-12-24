import { Worker } from 'node:worker_threads';
import { getL10nBundle, l10n, type L10nBundle } from '../core/l10n';
import { parseMap } from '../formats/map/mapFile';
import type { MapBuildRequest } from '../game/mapgen/buildRequestedMap';
import { getRetailUsageTable, type RetailUsageTable } from '../game/mapgen/catalogue/retailUsageTable';
import type { GeneratedMap } from '../game/mapgen/generatorBackend';

export interface MapBuildWorkerData {
  request: MapBuildRequest;
  usage: RetailUsageTable;
  l10n: L10nBundle | undefined;
}

export type MapBuildReply = Omit<GeneratedMap, 'map'> | { error: string };

export const buildMapInWorker = (script: string, request: MapBuildRequest, signal?: AbortSignal): Promise<GeneratedMap> =>
  new Promise((resolve, reject) => {
    const stopped = () => new Error(l10n.t('Not generated'));

    if (signal?.aborted) {
      reject(stopped());
      return;
    }
    const workerData: MapBuildWorkerData = { request, usage: getRetailUsageTable(), l10n: getL10nBundle() };
    const worker = new Worker(script, { workerData });
    const settle = (finish: () => void) => {
      signal?.removeEventListener('abort', abort);
      void worker.terminate();
      finish();
    };
    const abort = () => settle(() => reject(stopped()));

    signal?.addEventListener('abort', abort);
    worker.once('message', (reply: MapBuildReply) =>
      settle(() => ('error' in reply ? reject(new Error(reply.error)) : resolve({ ...reply, map: parseMap(reply.bytes) }))),
    );
    worker.once('error', (error) => settle(() => reject(error)));
    worker.once('exit', (code) => settle(() => reject(new Error(l10n.t('The generator stopped without a map (exit code {0})', code)))));
  });
