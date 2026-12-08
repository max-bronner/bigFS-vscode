import { getPinnedKey } from '../../game/objects/objectGraph';
import type { GraphNode } from '../../game/objects/objectGraph';
import type { PageContext } from './pageState';

export const unpinNode = ({ state, vscode }: Pick<PageContext, 'state' | 'vscode'>, node: GraphNode): void => {
  const pinned = (state.sentGraph?.nodes ?? [])
    .filter((each) => each.isPinned && each.id !== node.id && each.namespace)
    .map((each) => getPinnedKey(each.namespace!, each.title));

  vscode.postMessage({ kind: 'pin', layoutKey: state.layoutKey, pinned });
};
