import type { GraphNode } from '../../game/objects/objectGraph';

export interface NodeViewCache<View> {
  take(node: GraphNode, drawnAs: string, create: () => View): View;
  sweep(): void;
}

interface KeptView<View> {
  node: GraphNode;
  text?: string;
  drawnAs: string;
  view: View;
}

export const createNodeViewCache = <View>(): NodeViewCache<View> => {
  let kept = new Map<string, KeptView<View>>();
  let taken = new Map<string, KeptView<View>>();

  return {
    take(node, drawnAs, create) {
      const entry = kept.get(node.id);
      let text: string | undefined;
      const isSame =
        entry !== undefined &&
        entry.drawnAs === drawnAs &&
        (entry.node === node || (entry.text ??= JSON.stringify(entry.node)) === (text = JSON.stringify(node)));
      const view = entry && isSame ? entry.view : create();

      kept.delete(node.id);
      taken.set(node.id, { node, drawnAs, view, text: entry?.node === node ? entry.text : text });
      return view;
    },
    sweep() {
      kept = taken;
      taken = new Map();
    },
  };
};
