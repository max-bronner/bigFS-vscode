import type { Catalogue } from '../../../game/mapgen/catalogue/buildCatalogue';
import { provideRetailUsageTable, type RetailUsageTable } from '../../../game/mapgen/catalogue/retailUsageTable';
import type { GeneratorPlanPreview, GeneratorPreview } from '../../../game/mapgen/generatorBackend';
import { PANEL_GENERATOR } from '../../../game/mapgen/panelGenerator';
import type { PreviewReply, PreviewRequest, PreviewWorkerMessage } from './generatorProtocol';

let loadOrderCatalogue: Catalogue | undefined;

export const takeUsageTable = (table: RetailUsageTable): void => provideRetailUsageTable(() => table);

export const takeCatalogue = (catalogue: Catalogue | undefined): void => {
  loadOrderCatalogue = catalogue;
};

const readRequest = (request: PreviewRequest): PreviewRequest => {
  const settings = PANEL_GENERATOR.readSettings(request.settings);

  if ('refusal' in settings) {
    throw new Error(settings.refusal);
  }
  return { ...request, settings, catalogue: request.catalogue ?? loadOrderCatalogue };
};

export const runPreview = (request: PreviewRequest): GeneratorPreview => PANEL_GENERATOR.preview(readRequest(request));

export const runPlanPreview = (request: PreviewRequest): GeneratorPlanPreview | undefined => PANEL_GENERATOR.previewPlan?.(readRequest(request));

const listTransfers = (preview: GeneratorPreview): Transferable[] => [
  preview.samples.buffer,
  preview.planes.buffer,
  preview.objects.xs.buffer,
  preview.objects.ys.buffer,
  preview.objects.roles.buffer,
  preview.farmSpots.xs.buffer,
  preview.farmSpots.ys.buffer,
  preview.farmSpots.owners.buffer,
];

export const servePreviews = (scope: { onmessage: ((event: MessageEvent<PreviewWorkerMessage>) => void) | null; postMessage(message: PreviewReply, transfer?: Transferable[]): void }): void => {
  scope.onmessage = (event) => {
    const message = event.data;

    if ('kind' in message) {
      takeUsageTable(message.table);
      takeCatalogue(message.catalogue);
      return;
    }
    try {
      const plan = runPlanPreview(message);

      if (plan) {
        scope.postMessage({ ...plan, stage: 'plan' });
      }
      const result = runPreview(message);

      scope.postMessage(result, listTransfers(result));
    } catch (error) {
      scope.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
    }
  };
};
