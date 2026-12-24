import type { GraphNode, ObjectGraph } from '../../game/objects/objectGraph';
import { l10n } from '../../core/l10n';
import { openChoiceMenu } from '../shared/plane/choiceMenu';
import type { PageContext } from './pageState';

export interface ModuleDropContext extends PageContext {
  notify(text: string): void;
  moveModuleTo(module: GraphNode, target: GraphNode, mode: 'move' | 'copy'): void;
}

const isObjectNode = (node: GraphNode) =>
  node.kind === 'object' || (node.kind === 'definition' && node.namespace?.toLowerCase() === 'object');

export const describeModuleDropRefusal = (graph: Pick<ObjectGraph, 'nodes' | 'wires'>, module: GraphNode, target: GraphNode): string | undefined => {
  const slot = graph.wires.find((wire) => wire.kind === 'module' && wire.to === module.id)?.from;
  const owner = graph.nodes.find((node) => node.slots.some((each) => each.id === slot))?.id;

  if (!isObjectNode(target)) {
    return l10n.t('A module goes into an object; {0} is not one', target.title);
  }
  if (target.id === owner || target.id === module.id) {
    return l10n.t('{0} is written in {1} already', module.title, target.title);
  }
  if (!target.place || target.place.isReadOnly) {
    return l10n.t('{0} is in a file bigFS does not write: edit it in your mod first', target.title);
  }
  return undefined;
};

export const createModuleDrop = (context: ModuleDropContext) => {
  const {
    state,
    elements: { viewport },
    notify,
    moveModuleTo,
  } = context;
  let marked: HTMLElement | undefined;

  const findTargetAt = (module: GraphNode, clientX: number, clientY: number): GraphNode | undefined => {
    const hit = document
      .elementsFromPoint(clientX, clientY)
      .map((each) => each.closest<HTMLElement>('.node'))
      .find((each) => each && each.dataset.node !== module.id);

    return hit ? state.views.get(hit.dataset.node ?? '')?.node : undefined;
  };

  const mark = (view: HTMLElement | undefined, className: 'drop-target' | 'drop-refused' | undefined) => {
    marked?.classList.remove('drop-target', 'drop-refused');
    marked = view;
    if (view && className) {
      view.classList.add(className);
    }
  };

  const hover = (module: GraphNode, clientX: number, clientY: number) => {
    const target = module.kind === 'module' && state.graph ? findTargetAt(module, clientX, clientY) : undefined;
    const view = target && state.views.get(target.id)?.view;

    if (!target || !view || !isObjectNode(target)) {
      mark(undefined, undefined);
      return;
    }
    mark(view, describeModuleDropRefusal(state.graph!, module, target) ? 'drop-refused' : 'drop-target');
  };

  const drop = (module: GraphNode, clientX: number, clientY: number): boolean => {
    mark(undefined, undefined);

    const target = module.kind === 'module' && state.graph ? findTargetAt(module, clientX, clientY) : undefined;

    if (!target || !isObjectNode(target)) {
      return false;
    }

    const refusal = describeModuleDropRefusal(state.graph!, module, target);

    if (refusal) {
      notify(refusal);
      return true;
    }

    const box = viewport.getBoundingClientRect();

    openChoiceMenu(viewport, { x: clientX - box.left, y: clientY - box.top }, l10n.t('Put {0} into {1}?', module.title, target.title), [
      {
        label: l10n.t('Move here'),
        tooltip: l10n.t('Remove {0} from where it is written and write it into {1}', module.title, target.title),
        run: () => moveModuleTo(module, target, 'move'),
      },
      {
        label: l10n.t('Copy here'),
        tooltip: l10n.t('Write a copy of {0} into {1}, under a tag of its own', module.title, target.title),
        run: () => moveModuleTo(module, target, 'copy'),
      },
      { label: l10n.t('Cancel'), tooltip: l10n.t('Leave {0} where it is', module.title), run: () => undefined },
    ]);
    return true;
  };

  const clear = () => mark(undefined, undefined);

  return { hover, drop, clear };
};
