export const startPreviewWorkerOnce = <Started>(start: () => Promise<Started | undefined>, wire: (started: Started) => void): (() => Promise<Started | undefined>) => {
  let starting: Promise<Started | undefined> | undefined;

  return () => {
    starting ??= start().then((started) => {
      if (started) {
        wire(started);
      }
      return started;
    });
    return starting;
  };
};
