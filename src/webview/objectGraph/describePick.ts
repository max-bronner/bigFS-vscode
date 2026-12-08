import type { GraphNode, GraphPort } from '../../game/objects/objectGraph';
import { listNodeRows } from '../../game/objects/objectGraph';
import { describeNamespace } from './namespaceStyle';
import { l10n } from '../../core/l10n';

export const describePick = (node: GraphNode, port: GraphPort): string | undefined => {
  const row = listNodeRows(node).find((each) => each.ports.some((one) => one.id === port.id));

  if (!row) {
    return undefined;
  }

  const before = row.value.slice(0, Math.max(0, row.value.indexOf(port.name))).split(/\s+/);
  const slots = before.filter((word) => /^[A-Z][A-Z0-9_]*$/.test(word)).map((word) => word.toLowerCase().replace(/_/g, ' '));
  const field = [...slots, describeNamespace(row.isHeader ? 'Parent' : row.keyword).toLowerCase()].join(' ');
  const place = node.kind === 'module' ? `${node.keyword} #${node.order}` : node.title;

  return l10n.t('{0} ({1}), now {2}', `${field.charAt(0).toUpperCase()}${field.slice(1)}`, place, port.name);
};
