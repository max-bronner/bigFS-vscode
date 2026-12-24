import { l10n } from '../../core/l10n';

type MapViewKind = '2d' | '3d';

export type MapToolId = 'create' | 'select' | 'waypoints' | 'areas' | 'water' | 'roads' | 'terrain' | 'scatter' | 'scripts' | 'play';

export interface MapTool {
  id: MapToolId;
  label: string;
  key: string;
  help: string;
  icon: string;
  isBuilt: boolean;
}

export const MAP_TOOLS: readonly MapTool[] = [
  {
    id: 'create',
    label: l10n.t('Create'),
    key: '0',
    help: l10n.t('set up a new map\'s size, ground and players, and generate terrain'),
    icon: '<path d="M8 2.5v11M2.5 8h11"/><rect x="1.5" y="1.5" width="13" height="13" rx="2"/>',
    isBuilt: true,
  },
  {
    id: 'select',
    label: l10n.t('Select'),
    key: '1',
    help: l10n.t('select, move and turn objects and areas'),
    icon: '<path d="M3.5 1.5v11l3-3 2 4.5 2-1-2-4.5h4z"/>',
    isBuilt: true,
  },
  {
    id: 'waypoints',
    label: l10n.t('Waypoints'),
    key: '2',
    help: l10n.t('place and link waypoints'),
    icon: '<path d="M8 1.5l3 3-3 3-3-3z"/><path d="M8 7.5v7"/>',
    isBuilt: true,
  },
  {
    id: 'areas',
    label: l10n.t('Areas'),
    key: '3',
    help: l10n.t('draw and reshape trigger areas'),
    icon: '<path d="M2.5 5.5l5-3 6 3-1 7h-8z"/>',
    isBuilt: true,
  },
  {
    id: 'water',
    label: l10n.t('Water'),
    key: '4',
    help: l10n.t('draw and reshape lakes, rivers and shore wave lines; 4 again changes which'),
    icon: '<path d="M1.5 6.5q1.6-2 3.25 0t3.25 0 3.25 0 3.25 0M1.5 10.5q1.6-2 3.25 0t3.25 0 3.25 0 3.25 0"/>',
    isBuilt: true,
  },
  {
    id: 'roads',
    label: l10n.t('Roads'),
    key: '5',
    help: l10n.t('lay, join, reshape and delete roads'),
    icon: '<path d="M4 14.5l2.5-13M12 14.5l-2.5-13M8 14v-2.5M8 9V6.5M8 4V2.5"/>',
    isBuilt: true,
  },
  {
    id: 'terrain',
    label: l10n.t('Terrain'),
    key: '6',
    help: l10n.t('raise, lower, flatten, smooth and ramp the ground, and paint passability'),
    icon: '<path d="M1.5 13.5l4.5-8 3 5 2-3 3.5 6z"/>',
    isBuilt: true,
  },
  {
    id: 'scatter',
    label: l10n.t('Map brush'),
    key: '7',
    help: l10n.t('paint a map brush\'s trees, shrubs, props and ground, Shift erases its objects'),
    icon: '<path d="M4 6.5l2-4 2 4zM10 9.5l2-4 2 4zM3 13.5l2-4 2 4z"/><path d="M5 6.5v1.5M12 9.5v1.5M5 13.5v1"/>',
    isBuilt: true,
  },
  {
    id: 'scripts',
    label: l10n.t('Scripts'),
    key: '9',
    help: l10n.t('read and check the map\'s scripts and see what they use on the map; / searches them'),
    icon: '<path d="M6 2.5c-3 0-.5 5-3.5 5.5 3 .5.5 5.5 3.5 5.5M10 2.5c3 0 .5 5 3.5 5.5-3 .5-.5 5.5-3.5 5.5"/>',
    isBuilt: true,
  },
  {
    id: 'play',
    label: l10n.t({ message: 'Play', comment: 'the playground tool' }),
    key: '8',
    help: l10n.t('try objects and effects on the playground; nothing is saved'),
    icon: '<path d="M4.5 2.5v11l9-5.5z"/>',
    isBuilt: true,
  },
];

export interface ToolContext {
  view: MapViewKind;
  readOnly: boolean;
}

export const getTool = (id: MapToolId): MapTool => MAP_TOOLS.find((tool) => tool.id === id)!;

export const findToolByKey = (key: string): MapTool | undefined => MAP_TOOLS.find((tool) => tool.key === key);

export const isToolShown = (id: MapToolId, view: MapViewKind): boolean => id !== 'play' || view === '3d';

export const isToolEnabled = (id: MapToolId, { view, readOnly }: ToolContext): boolean =>
  getTool(id).isBuilt && isToolShown(id, view) && (!readOnly || id === 'select' || id === 'scripts' || id === 'play');

export const formatToolTitle = (id: MapToolId, context: ToolContext): string => {
  const tool = getTool(id);
  const base = `${tool.label} · ${tool.key}`;

  return !tool.isBuilt
    ? l10n.t('{0} · coming in a later version', base)
    : !isToolShown(id, context.view)
      ? l10n.t('{0} · in the 3D view', base)
      : !isToolEnabled(id, context)
        ? l10n.t('{0} · not on a read-only map', base)
        : base;
};

export const TOOL_HELP: readonly [string, string][] = MAP_TOOLS.map((tool) => [
  `${tool.key}`,
  l10n.t('{0}: {1}{2}', tool.label, tool.help, tool.isBuilt ? '' : l10n.t(' (coming in a later version)')),
]);

export const getToolTab = (id: MapToolId): 'objects' | 'playground' | 'script' =>
  id === 'play' ? 'playground' : id === 'scripts' ? 'script' : 'objects';

export const fitToolToView = (id: MapToolId, view: MapViewKind): MapToolId => (isToolShown(id, view) ? id : 'select');
