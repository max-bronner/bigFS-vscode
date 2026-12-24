import type { FromObjectGraphPage, GraphLayoutState, GraphOwnership } from './protocol';
import type { GraphNode, GraphPort, GraphWire, ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import type { NodeMeasure, Point } from '../../game/objects/objectGraphLayout';
import type { SchemaFieldDescription } from '../../game/objects/objectBlocks';
import type { ObjectConcept } from '../../game/objects/objectConcepts';
import type { GraphFrame } from '../../game/objects/objectFrames';
import { NO_FACTS } from '../../game/objects/objectFacts';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import type { VsCodeApi } from '../shared/vscodeApi';
import { element } from '../shared/element';
import type { NamePicker } from '../shared/plane/namePicker';
import { SVG_NAMESPACE } from '../shared/plane/wirePath';

export interface ViewState {
  isHidingSounds: boolean;
  isShowingMinimap: boolean | undefined;
  level: 'overview' | 'detail';
  concepts: ObjectConcept[];
  inspectorWidth?: number;
}

export interface DrawnNode {
  node: GraphNode;
  view: HTMLElement;
  measure: NodeMeasure;
}

export interface DrawnWire {
  line: SVGPathElement;
  end?: SVGCircleElement;
}

export interface PageState {
  revision: number;
  layoutKey: string;
  sentGraph: ObjectGraph | undefined;
  sentFacts: OverviewFacts;
  isOverviewSetAside: boolean;
  graph: ObjectGraph | undefined;
  revealedPorts: Set<string>;
  viewState: ViewState;
  frameViews: Map<string, { frame: GraphFrame; view: HTMLElement }>;
  framesByNode: Map<string, string>;
  layout: GraphLayoutState;
  positions: Record<string, Point>;
  views: Map<string, DrawnNode>;
  portOwners: Map<string, string>;
  portsById: Map<string, GraphPort>;
  wiresByNode: Map<string, GraphWire[]>;
  wireViews: Map<string, DrawnWire>;
  selected: Set<string>;
  selectedWire: string | undefined;
  isSnapping: boolean;
  picker: NamePicker | undefined;
  pickerKey: string | undefined;
  pickerPort: GraphPort | undefined;
  appliedEdit: { text: string; where?: string; uri: string; line: number; node?: string } | undefined;
  usesButton: { node: string; button: HTMLButtonElement } | undefined;
  menu: HTMLElement | undefined;
  describeFieldsOf: { context: string; describe: (fields: readonly SchemaFieldDescription[]) => void } | undefined;
  pendingFit: boolean;
  isShowingStartHint: boolean;
  loadingPort: string | undefined;
  names: Map<string, { names: string[]; marks: Record<string, string> }>;
  fieldDescriptions: Map<string, SchemaFieldDescription[]>;
  isAwaitingDrawing: boolean;
  queuedEdit: { action: ObjectGraphAction; graph: ObjectGraph } | undefined;
  shownNotice: string | undefined;
  definitionKinds: string[] | undefined;
  ownership: GraphOwnership | undefined;
}

export const createPageState = (saved: unknown): PageState => ({
  revision: 0,
  layoutKey: '',
  sentGraph: undefined,
  sentFacts: NO_FACTS,
  isOverviewSetAside: false,
  graph: undefined,
  revealedPorts: new Set(),
  viewState: {
    isHidingSounds: true,
    isShowingMinimap: undefined,
    level: 'overview',
    concepts: [],
    ...(saved as object | undefined),
  } as ViewState,
  frameViews: new Map(),
  framesByNode: new Map(),
  layout: { positions: {}, collapsed: {}, extended: {}, sections: {}, expanded: [] },
  positions: {},
  views: new Map(),
  portOwners: new Map(),
  portsById: new Map(),
  wiresByNode: new Map(),
  wireViews: new Map(),
  selected: new Set(),
  selectedWire: undefined,
  isSnapping: false,
  picker: undefined,
  pickerKey: undefined,
  pickerPort: undefined,
  appliedEdit: undefined,
  usesButton: undefined,
  menu: undefined,
  describeFieldsOf: undefined,
  pendingFit: false,
  isShowingStartHint: false,
  loadingPort: undefined,
  names: new Map(),
  fieldDescriptions: new Map(),
  isAwaitingDrawing: false,
  queuedEdit: undefined,
  shownNotice: undefined,
  definitionKinds: undefined,
  ownership: undefined,
});

export interface PageElements {
  root: HTMLElement;
  toolbar: HTMLElement;
  viewport: HTMLElement;
  world: HTMLElement;
  wireLayer: SVGSVGElement;
  minimap: HTMLCanvasElement;
  status: HTMLElement;
  overviewHost: HTMLElement;
  detailBar: HTMLElement;
  breadcrumb: HTMLElement;
  conceptChips: HTMLElement;
  heading: HTMLElement;
  emptyState: HTMLElement;
  zoomLabel: HTMLElement;
}

export const createPageElements = (): PageElements => ({
  root: document.getElementById('root')!,
  toolbar: element('div', undefined, 'toolbar'),
  viewport: element('div', undefined, 'viewport'),
  world: element('div', undefined, 'world'),
  wireLayer: document.createElementNS(SVG_NAMESPACE, 'svg'),
  minimap: element('canvas', undefined, 'minimap'),
  status: element('div', undefined, 'status'),
  overviewHost: element('div', undefined, 'overview-host'),
  detailBar: element('div', undefined, 'detail-bar'),
  breadcrumb: element('nav', undefined, 'breadcrumb'),
  conceptChips: element('div', undefined, 'concept-chips'),
  heading: element('span', '', 'heading'),
  emptyState: element('div', undefined, 'empty-state'),
  zoomLabel: element('span', '100%', 'zoom'),
});

export interface PageContext {
  state: PageState;
  elements: PageElements;
  vscode: VsCodeApi<FromObjectGraphPage>;
}
