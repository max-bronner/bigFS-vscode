import type { PageState } from './createPreviewSettings';

const readRecord = (state: unknown): Record<string, unknown> =>
  typeof state === 'object' && state !== null ? { ...(state as Record<string, unknown>) } : {};

export const createStateSlot = (pageState: PageState, key: string): PageState => ({
  getState: () => readRecord(pageState.getState())[key],
  setState: (value) => pageState.setState({ ...readRecord(pageState.getState()), [key]: value }),
});
