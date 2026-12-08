export interface FileChange {
  key: string;
  before: Uint8Array | undefined;
  after: Uint8Array | undefined;
}

export interface EditStep {
  changes: FileChange[];
}

export interface EditedFile {
  key: string;
  content: Uint8Array | undefined;
}

export interface FileEditLimits {
  maxSteps: number;
  maxBytes: number;
}

export interface FileEditHistory {
  find(key: string): EditedFile | undefined;
  list(): EditedFile[];
  record(files: readonly EditedFile[], readSaved: (key: string) => Uint8Array | undefined): EditStep;
  undo(step: EditStep): void;
  redo(step: EditStep): void;
  listUnsaved(): EditedFile[];
  markSaved(written: readonly EditedFile[]): void;
  clear(): void;
}

const NO_LIMITS: FileEditLimits = { maxSteps: Infinity, maxBytes: Infinity };

const isSameContent = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean =>
  a === b || (!!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]));

const countBytes = (steps: readonly EditStep[]): number => {
  const arrays = new Set<Uint8Array>();

  for (const { changes } of steps) {
    for (const { before, after } of changes) {
      if (before) {
        arrays.add(before);
      }
      if (after) {
        arrays.add(after);
      }
    }
  }
  return [...arrays].reduce((total, array) => total + array.length, 0);
};

const foldInto = (oldest: EditStep, next: EditStep): void => {
  for (const change of oldest.changes) {
    const later = next.changes.find((each) => each.key === change.key);

    if (later) {
      later.before = change.before;
    } else {
      next.changes.push({ ...change });
    }
  }
  oldest.changes.length = 0;
};

export const createFileEditHistory = (restored: readonly EditedFile[] = [], limits: FileEditLimits = NO_LIMITS): FileEditHistory => {
  const current = new Map<string, Uint8Array | undefined>(restored.map((file) => [file.key, file.content]));
  const saved = new Map<string, Uint8Array | undefined>();
  const steps: { step: EditStep; isDone: boolean }[] = [];
  const setDone = (step: EditStep, isDone: boolean) => {
    const kept = steps.find((each) => each.step === step);

    if (kept) {
      kept.isDone = isDone;
    }
  };

  return {
    find: (key) => (current.has(key) ? { key, content: current.get(key) } : undefined),
    list: () => [...current].map(([key, content]) => ({ key, content })),
    record: (files, readSaved) => {
      while (steps.length && !steps[steps.length - 1].isDone) {
        steps.pop()!.step.changes.length = 0;
      }
      const changes = files.map(({ key, content }) => {
        if (!current.has(key)) {
          const before = readSaved(key);

          saved.set(key, before);
          current.set(key, before);
        }
        const change = { key, before: current.get(key), after: content };

        current.set(key, content);
        return change;
      });
      const step = { changes };

      steps.push({ step, isDone: true });
      while (steps.length > 1 && (steps.length > limits.maxSteps || countBytes(steps.map((each) => each.step)) > limits.maxBytes)) {
        foldInto(steps.shift()!.step, steps[0].step);
      }
      return step;
    },
    undo: (step) => {
      [...step.changes].reverse().forEach((change) => current.set(change.key, change.before));
      setDone(step, false);
    },
    redo: (step) => {
      step.changes.forEach((change) => current.set(change.key, change.after));
      setDone(step, true);
    },
    listUnsaved: () =>
      [...current]
        .filter(([key, content]) => !saved.has(key) || !isSameContent(saved.get(key), content))
        .map(([key, content]) => ({ key, content })),
    markSaved: (written) => written.forEach((file) => saved.set(file.key, file.content)),
    clear: () => {
      current.clear();
      saved.clear();
      steps.length = 0;
    },
  };
};
