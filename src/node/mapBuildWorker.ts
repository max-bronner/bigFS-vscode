import './configureWorkerL10n';
import { parentPort, workerData } from 'node:worker_threads';
import { describeError } from '../core/errors';
import { buildRequestedMap } from '../game/mapgen/buildRequestedMap';
import { provideRetailUsageTable } from '../game/mapgen/catalogue/retailUsageTable';
import type { MapBuildReply, MapBuildWorkerData } from './buildMapInWorker';

const { request, usage } = workerData as MapBuildWorkerData;

const build = (): MapBuildReply => {
  try {
    provideRetailUsageTable(() => usage);
    const { bytes, report, mapIni } = buildRequestedMap(request);

    return { bytes, report, mapIni };
  } catch (error) {
    return { error: describeError(error) };
  }
};

parentPort?.postMessage(build());
