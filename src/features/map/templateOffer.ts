export const offerTemplatesWhenReady = async (
  whenReady: () => Promise<void>,
  listTemplates: () => string[],
  sent: readonly string[],
  send: (templates: string[]) => unknown,
): Promise<void> => {
  await whenReady();

  const templates = listTemplates();

  if (templates.length !== sent.length || templates.some((name, at) => name !== sent[at])) {
    await send(templates);
  }
};
