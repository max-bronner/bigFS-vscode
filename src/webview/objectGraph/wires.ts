import type { GraphNode, GraphPort, GraphWire } from '../../game/objects/objectGraph';
import { INPUT_PORT_TOP, NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { getNamespaceFamily } from './namespaceStyle';
import { paintFamily } from './familyView';
import { SVG_NAMESPACE, getWirePath } from '../shared/plane/wirePath';
import { createWireProbe } from '../shared/plane/wireProbe';
import type { DrawnWire, PageContext } from './pageState';
import type { Plane } from '../shared/plane/plane';

export interface WiresContext extends PageContext {
  plane: Plane;
  startWireDrag(port: GraphPort, event: PointerEvent): void;
}

export const createWires = ({ state, elements: { world, wireLayer }, plane, startWireDrag }: WiresContext) => {
  const probeWires = createWireProbe(wireLayer, plane);

  const viewSources = new WeakMap<DrawnWire, { wire: GraphWire; target?: GraphNode; port?: GraphPort }>();

  const findPort = (id: string): GraphPort | undefined => state.portsById.get(id);

  const getPortPoint = (id: string): Point | undefined => {
    const owner = state.portOwners.get(id);
    const at = owner && state.positions[owner];
    const measured = owner && state.views.get(owner)?.measure;

    return at && measured ? { x: at.x + NODE_WIDTH, y: at.y + measured.ports[id] } : undefined;
  };

  const getInputPoint = (id: string): Point | undefined => {
    const at = state.positions[id];

    return at && { x: at.x, y: at.y + INPUT_PORT_TOP };
  };

  const drawWire = (wire: GraphWire) => {
    const from = getPortPoint(wire.from);
    const to = getInputPoint(wire.to);
    const shown = state.wireViews.get(wire.id);

    if (!shown || !from || !to) {
      return;
    }

    const path = getWirePath(from, to, Math.min(state.positions[state.portOwners.get(wire.from)!].y, state.positions[wire.to].y));

    shown.line.setAttribute('d', path);
    shown.end?.setAttribute('cx', String(to.x));
    shown.end?.setAttribute('cy', String(to.y));
  };

  const redrawWiresOf = (ids: Iterable<string>) => {
    const done = new Set<string>();

    for (const id of ids) {
      for (const wire of state.wiresByNode.get(id) ?? []) {
        if (!done.has(wire.id)) {
          done.add(wire.id);
          drawWire(wire);
        }
      }
    }
  };

  const setSelection = (ids: Iterable<string>, wire?: string) => {
    const linked = new Set<string>();

    state.selected.clear();
    for (const id of ids) {
      state.selected.add(id);
      for (const each of state.wiresByNode.get(id) ?? []) {
        linked.add(each.id);
      }
    }
    state.selectedWire = wire;
    for (const [id, { view }] of state.views) {
      view.classList.toggle('selected', state.selected.has(id));
    }
    const isLinking = linked.size > 0 && linked.size < state.wireViews.size;

    world.classList.toggle('linking', isLinking);
    for (const [id, { line, end }] of state.wireViews) {
      line.classList.toggle('selected', id === wire);
      line.classList.toggle('linked', isLinking && linked.has(id));
      end?.classList.toggle('selected', id === wire);
    }
  };

  const findWireAt = (clientX: number, clientY: number): string | undefined =>
    probeWires(clientX, clientY, [...state.wireViews].map(([id, { line }]) => [id, line] as const));

  const createWireView = (wire: GraphWire, kept?: DrawnWire) => {
    const target = state.views.get(wire.to)?.node;
    const port = wire.kind === 'reference' ? findPort(wire.from) : undefined;
    const source = kept && viewSources.get(kept);

    if (kept && source?.wire === wire && source.target === target && source.port === port) {
      wireLayer.append(kept.line, ...(kept.end ? [kept.end] : []));
      state.wireViews.set(wire.id, kept);
      return;
    }

    const line = document.createElementNS(SVG_NAMESPACE, 'path');
    const family = getNamespaceFamily(target?.namespace ?? target?.keyword ?? '');

    line.setAttribute('class', `wire ${wire.kind}${target?.kind === 'missing' ? ' missing' : ''}`);
    paintFamily(line, family);

    const shown: DrawnWire = { line };

    wireLayer.append(line);
    if (port) {
      const end = document.createElementNS(SVG_NAMESPACE, 'circle');

      end.setAttribute('class', 'wire-end');
      end.setAttribute('r', '6');
      paintFamily(end, family);
      end.onpointerdown = (event) => {
        if (event.button === 0) {
          setSelection([], wire.id);
          startWireDrag(port, event);
        }
      };
      wireLayer.append(end);
      shown.end = end;
    }
    viewSources.set(shown, { wire, target, port });
    state.wireViews.set(wire.id, shown);
  };

  return { findPort, getPortPoint, drawWire, redrawWiresOf, setSelection, createWireView, findWireAt };
};
