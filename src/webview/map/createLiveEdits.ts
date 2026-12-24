export interface LiveField {
  id: string;
  key: string;
  read(): unknown;
  show(value: unknown): void;
  send(value: unknown): void;
}

export interface LiveEdits {
  preview(field: LiveField, value: unknown): void;
  keep(id: string, key: string): void;
  revert(id: string, key: string): { value: unknown } | undefined;
  flush(exceptId?: string): void;
  isPending(id: string, key: string): boolean;
}

export const createLiveEdits = (): LiveEdits => {
  let pending: { field: LiveField; before: unknown; value: unknown } | undefined;

  const isPending = (id: string, key: string) => pending?.field.id === id && pending.field.key === key;
  const flush = (exceptId?: string) => {
    if (!pending || pending.field.id === exceptId) {
      return;
    }

    const { field, before, value } = pending;

    pending = undefined;
    if (JSON.stringify(value) !== JSON.stringify(before)) {
      field.send(value);
    }
  };

  return {
    preview(field, value) {
      if (!isPending(field.id, field.key)) {
        flush();
        pending = { field, before: field.read(), value };
      } else {
        pending!.value = value;
      }
      field.show(value);
    },
    keep(id, key) {
      if (isPending(id, key)) {
        flush();
      }
    },
    revert(id, key) {
      if (!pending || !isPending(id, key)) {
        return undefined;
      }

      const { field, before } = pending;

      pending = undefined;
      field.show(before);
      return { value: before };
    },
    flush,
    isPending,
  };
};
