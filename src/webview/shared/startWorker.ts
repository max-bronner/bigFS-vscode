export const startWorker = async (source: string | undefined): Promise<Worker | undefined> => {
  if (!source) {
    return undefined;
  }
  try {
    const code = await (await fetch(source)).text();
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(url);

    const revoke = () => URL.revokeObjectURL(url);

    worker.addEventListener('message', revoke, { once: true });
    worker.addEventListener('error', revoke, { once: true });
    return worker;
  } catch {
    return undefined;
  }
};
