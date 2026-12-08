import type { Memento } from 'vscode';
import { renderSettingsBlock } from '../../core/settingsBlock';
import { isRecord } from '../../core/isRecord';

export type PreviewKind = 'model' | 'texture' | 'object' | 'fx' | 'apt' | 'map';

export interface PreviewSettingsStore {
  renderBlock(): string;
  keep(changed: unknown): Thenable<void>;
}

export const createPreviewSettingsStore = (
  state: Memento,
  kind: PreviewKind,
): PreviewSettingsStore => {
  const key = `bigfs.previewSettings.${kind}`;

  return {
    renderBlock: () => renderSettingsBlock(state.get(key)),
    keep: (changed) => {
      if (!isRecord(changed)) {
        return Promise.resolve();
      }

      const stored = state.get<unknown>(key);
      const merged: Record<string, unknown> = isRecord(stored) ? { ...stored } : {};

      for (const [section, values] of Object.entries(changed)) {
        if (isRecord(values)) {
          merged[section] = { ...(isRecord(merged[section]) ? merged[section] : {}), ...values };
        }
      }
      return state.update(key, merged);
    },
  };
};
