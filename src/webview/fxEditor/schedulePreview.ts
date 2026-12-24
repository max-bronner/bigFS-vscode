import { post } from './page';
import type { FromFxEditorPage } from './protocol';

type PreviewMessage = Extract<FromFxEditorPage, { kind: 'previewField' | 'previewKeys' }>;

let pending: PreviewMessage | undefined;

export const schedulePreview = (message: PreviewMessage): void => {
  if (!pending) {
    requestAnimationFrame(() => {
      const due = pending;

      pending = undefined;
      if (due) {
        post(due);
      }
    });
  }
  pending = message;
};

export const dropScheduledPreview = (): void => {
  pending = undefined;
};

export const endPreview = (): void => {
  pending = undefined;
  post({ kind: 'endPreview' });
};
