import type { PageState, SettingRules, SettingsSection } from '../shared/createPreviewSettings';
import { MAP_TOOLS } from './mapTools';
import type { MapToolId } from './mapTools';
import { l10n } from '../../core/l10n';
import { isRecord } from '../../core/isRecord';

export const PANELS = ['info', 'objects', 'overlays'] as const;

export type PanelName = (typeof PANELS)[number];

export type LayoutTarget = PanelName | 'immersive';

export type SidePanel = Exclude<PanelName, 'overlays'>;

export type PanelLayout = Record<PanelName, boolean>;

export type ViewKind = '2d' | '3d';

export type WindowKind = 'docked' | 'popped';

export type WindowLayouts = Record<WindowKind, Record<ViewKind, PanelLayout>>;

export type WidthClass = 'wide' | 'medium' | 'narrow';

export type PanelPlacement = 'column' | 'drawer' | 'none';

export const DEFAULT_LAYOUTS: WindowLayouts = {
  docked: {
    '2d': { info: true, objects: true, overlays: true },
    '3d': { info: false, objects: true, overlays: true },
  },
  popped: {
    '2d': { info: true, objects: true, overlays: true },
    '3d': { info: false, objects: true, overlays: true },
  },
};

export const WIDE_PAGE = 1100;
export const MEDIUM_PAGE = 700;
const MIN_PANEL_WIDTH = 200;
const MAX_PANEL_WIDTH = 600;
const MAX_PANEL_SHARE = 0.45;

export const PANEL_SECTION = 'panels';

export const PANEL_SETTINGS: SettingRules<Record<WindowKind, unknown>> = {
  docked: { fallback: DEFAULT_LAYOUTS.docked, check: isRecord },
  popped: { fallback: DEFAULT_LAYOUTS.popped, check: isRecord },
};

export const readWindowLayouts = (held: unknown, fallback: WindowLayouts = DEFAULT_LAYOUTS): WindowLayouts => {
  const read = (windowKind: WindowKind, view: ViewKind): PanelLayout => {
    const windowRecord = isRecord(held) ? held[windowKind] : undefined;
    const viewRecord = isRecord(windowRecord) ? windowRecord[view] : undefined;

    return Object.fromEntries(
      PANELS.map((panel) => {
        const value = isRecord(viewRecord) ? viewRecord[panel] : undefined;

        return [panel, typeof value === 'boolean' ? value : fallback[windowKind][view][panel]];
      }),
    ) as PanelLayout;
  };

  return {
    docked: { '2d': read('docked', '2d'), '3d': read('docked', '3d') },
    popped: { '2d': read('popped', '2d'), '3d': read('popped', '3d') },
  };
};

export type WindowTools = Record<WindowKind, Record<ViewKind, MapToolId>>;

export const DEFAULT_TOOLS: WindowTools = {
  docked: { '2d': 'select', '3d': 'select' },
  popped: { '2d': 'select', '3d': 'select' },
};

export const readWindowTools = (held: unknown, fallback: WindowTools = DEFAULT_TOOLS): WindowTools => {
  const read = (windowKind: WindowKind, view: ViewKind): MapToolId => {
    const windowRecord = isRecord(held) ? held[windowKind] : undefined;
    const viewRecord = isRecord(windowRecord) ? windowRecord[view] : undefined;
    const tool = isRecord(viewRecord) ? viewRecord.tool : undefined;

    return MAP_TOOLS.find((candidate) => candidate.id === tool)?.id ?? fallback[windowKind][view];
  };

  return {
    docked: { '2d': read('docked', '2d'), '3d': read('docked', '3d') },
    popped: { '2d': read('popped', '2d'), '3d': read('popped', '3d') },
  };
};

export const getWidthClass = (width: number): WidthClass =>
  width >= WIDE_PAGE ? 'wide' : width >= MEDIUM_PAGE ? 'medium' : 'narrow';

export const clampPanelWidth = (width: number, pageWidth: number): number =>
  Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(width, MAX_PANEL_WIDTH, pageWidth * MAX_PANEL_SHARE)));

export const getPanelPlacement = (
  layout: PanelLayout,
  panel: SidePanel,
  widthClass: WidthClass,
  lastOpened: SidePanel,
  drawer: SidePanel | undefined,
): PanelPlacement => {
  if (widthClass === 'narrow') {
    return drawer === panel ? 'drawer' : 'none';
  }
  if (!layout[panel]) {
    return 'none';
  }
  if (widthClass === 'medium' && layout.info && layout.objects && panel !== lastOpened) {
    return 'none';
  }
  return 'column';
};

const otherSide = (panel: SidePanel): SidePanel => (panel === 'info' ? 'objects' : 'info');

export type EscapeStep = 'help' | 'drawer' | 'placing' | 'selection' | 'tool' | 'immersive';

export interface EscapeTargets {
  isHelpOpen: boolean;
  hasDrawer: boolean;
  isPlacing: boolean;
  hasSelection: boolean;
  isToolLeavable: boolean;
  isImmersive: boolean;
}

export const getEscapeStep = (targets: EscapeTargets): EscapeStep | undefined =>
  targets.isHelpOpen
    ? 'help'
    : targets.hasDrawer
      ? 'drawer'
      : targets.isPlacing
        ? 'placing'
        : targets.hasSelection
          ? 'selection'
          : targets.isToolLeavable
            ? 'tool'
            : targets.isImmersive
              ? 'immersive'
              : undefined;

export interface LayoutStore {
  readonly windowKind: WindowKind;
  readonly view: ViewKind;
  readonly layout: PanelLayout;
  readonly isImmersive: boolean;
  readonly drawer: SidePanel | undefined;
  readonly lastOpened: SidePanel;
  readonly widths: Partial<Record<SidePanel, number>>;
  readonly tool: MapToolId;
  setView(view: ViewKind): void;
  setTool(tool: MapToolId): void;
  setWindowKind(windowKind: WindowKind): void;
  toggle(panel: PanelName, widthClass: WidthClass): void;
  toggleImmersive(): void;
  closeDrawer(): void;
  setWidth(panel: SidePanel, width: number): void;
  setPanels(panels: Record<SidePanel, boolean>, windowKind: WindowKind, view: ViewKind): void;
}

export const createLayoutStore = (
  pageState: PageState,
  kept: SettingsSection<Record<WindowKind, unknown>>,
): LayoutStore => {
  const held = pageState.getState();
  let layouts = readWindowLayouts(held, readWindowLayouts(kept.values));
  let tools = readWindowTools(held, readWindowTools(kept.values));
  const heldWidths = isRecord(held) && isRecord(held.widths) ? held.widths : {};
  const widths: Partial<Record<SidePanel, number>> = {};
  let windowKind: WindowKind = 'docked';
  let view: ViewKind = '2d';
  let isImmersive = false;
  let drawer: SidePanel | undefined;
  let lastOpened: SidePanel = 'objects';

  for (const panel of ['info', 'objects'] as const) {
    const width = heldWidths[panel];

    if (typeof width === 'number' && Number.isFinite(width)) {
      widths[panel] = width;
    }
  }

  const toKept = (kind: WindowKind) => ({
    '2d': { ...layouts[kind]['2d'], tool: tools[kind]['2d'] },
    '3d': { ...layouts[kind]['3d'], tool: tools[kind]['3d'] },
  });
  const save = () => pageState.setState({ docked: toKept('docked'), popped: toKept('popped'), widths: { ...widths } });
  const keep = () => {
    save();
    kept.set(windowKind, toKept(windowKind));
  };
  const setLayout = (layout: PanelLayout) => {
    layouts = { ...layouts, [windowKind]: { ...layouts[windowKind], [view]: layout } };
    keep();
  };

  return {
    get windowKind() {
      return windowKind;
    },
    get view() {
      return view;
    },
    get layout() {
      return layouts[windowKind][view];
    },
    get isImmersive() {
      return isImmersive;
    },
    get drawer() {
      return drawer;
    },
    get lastOpened() {
      return lastOpened;
    },
    widths,
    get tool() {
      return tools[windowKind][view];
    },
    setView(next) {
      view = next;
    },
    setTool(next) {
      if (tools[windowKind][view] !== next) {
        tools = { ...tools, [windowKind]: { ...tools[windowKind], [view]: next } };
        keep();
      }
    },
    setWindowKind(next) {
      windowKind = next;
    },
    toggle(panel, widthClass) {
      const layout = layouts[windowKind][view];

      if (panel === 'overlays') {
        setLayout({ ...layout, overlays: !layout.overlays });
      } else if (widthClass === 'narrow') {
        drawer = drawer === panel ? undefined : panel;
      } else if (getPanelPlacement(layout, panel, widthClass, lastOpened, drawer) === 'column') {
        setLayout({ ...layout, [panel]: false });
      } else {
        lastOpened = panel;
        setLayout({ ...layout, [panel]: true, ...(widthClass === 'medium' ? { [otherSide(panel)]: false } : {}) });
      }
    },
    toggleImmersive() {
      isImmersive = !isImmersive;
    },
    closeDrawer() {
      drawer = undefined;
    },
    setWidth(panel, width) {
      widths[panel] = width;
      save();
    },
    setPanels({ info, objects }, kind, of) {
      layouts = { ...layouts, [kind]: { ...layouts[kind], [of]: { ...layouts[kind][of], info, objects } } };
      save();
      kept.set(kind, toKept(kind));
    },
  };
};

export const PANEL_HELP: readonly [string, string][] = [
  ['Z', l10n.t('immersive view: hide the bars, panels and overlays')],
  [l10n.t('Escape'), l10n.t('close the help, then stop placing, clear the selection, go back to Select, leave immersive')],
  [l10n.t('Command Palette'), l10n.t('bigFS Map: Toggle Map Info Panel, Objects Panel, 3D Overlays, Immersive View')],
  [l10n.t('Ctrl+K Z'), l10n.t('VS Code\'s Zen mode hides VS Code\'s own bars too')],
];
