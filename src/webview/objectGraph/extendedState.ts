import type { GraphLayoutState } from './protocol';

const FRAME_PREFIX = 'frame:';

export const planExtendAll = (
  layout: Pick<GraphLayoutState, 'collapsed'>,
  nodeIds: readonly string[],
  isExtended: boolean,
): Pick<GraphLayoutState, 'collapsed' | 'extended'> => ({
  extended: isExtended ? Object.fromEntries(nodeIds.map((id) => [id, true])) : {},
  collapsed: Object.fromEntries(Object.entries(layout.collapsed).filter(([id]) => id.startsWith(FRAME_PREFIX))),
});

export const toggleNodeExtended = (
  layout: Pick<GraphLayoutState, 'collapsed' | 'extended'>,
  id: string,
): Pick<GraphLayoutState, 'collapsed' | 'extended'> => {
  const isOn = !(layout.extended[id] ?? false) || (layout.collapsed[id] ?? false);

  return { extended: { ...layout.extended, [id]: isOn }, collapsed: { ...layout.collapsed, [id]: false } };
};
