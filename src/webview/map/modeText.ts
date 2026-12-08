import { l10n } from '../../core/l10n';
export type MapMode = { kind: 'place'; template: string };

export const describeMode = (mode: MapMode | undefined): string =>
  mode ? l10n.t('Click the map to place {0} · Esc cancels', mode.template) : '';
