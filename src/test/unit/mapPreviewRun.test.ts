import './provideRetailUsage';
import * as assert from 'assert';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import type { GeneratorPreviewRequest } from '../../game/mapgen/generatorBackend';
import { PANEL_GENERATOR } from '../../game/mapgen/panelGenerator';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';
import type { PreviewReply, PreviewWorkerMessage } from '../../webview/map/generator/generatorProtocol';
import { servePreviews, takeCatalogue } from '../../webview/map/generator/previewRun';

const createScope = () => {
  const replies: PreviewReply[] = [];
  const scope = { onmessage: null as ((event: MessageEvent<PreviewWorkerMessage>) => void) | null, postMessage: (message: PreviewReply) => void replies.push(message) };

  servePreviews(scope);
  return { replies, post: (data: PreviewWorkerMessage) => scope.onmessage!({ data } as MessageEvent<PreviewWorkerMessage>) };
};

suite('Map generator preview run', () => {
  const { preview, previewPlan } = PANEL_GENERATOR;
  let asked: GeneratorPreviewRequest<never, never>[] = [];

  setup(() => {
    asked = [];
    PANEL_GENERATOR.preview = (request) => {
      asked.push(request as never);
      return { id: request.id } as never;
    };
    PANEL_GENERATOR.previewPlan = undefined;
  });

  teardown(() => {
    PANEL_GENERATOR.preview = preview;
    PANEL_GENERATOR.previewPlan = previewPlan;
    takeCatalogue(undefined);
  });

  test("the worker paints each preview from the load order's catalogue the panel last sent, as Generate paints (key test)", () => {
    const catalogue: Catalogue = { textures: [], objects: [] };
    const { post } = createScope();
    const request = { id: 1, settings: { width: 240, height: 240, border: 30, players: 2, seed: 1 }, rules: DEFAULT_GENERATOR_RULES } as PreviewWorkerMessage;

    post({ kind: 'lists', table: readRetailUsageFile(process.cwd()) });
    post(request);
    post({ kind: 'lists', table: readRetailUsageFile(process.cwd()), catalogue });
    post({ ...request, id: 2 } as PreviewWorkerMessage);

    assert.deepStrictEqual(
      asked.map((each) => each.catalogue),
      [undefined, catalogue],
    );
  });
});
