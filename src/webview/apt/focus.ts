export const isWithin = (path: string, scope: string): boolean =>
  path === scope || path.startsWith(`${scope}/`);

export const parentPath = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

export const pathChain = (path: string): string[] => {
  const steps = path.split('/').filter(Boolean);

  return ['', ...steps.map((_, index) => `/${steps.slice(0, index + 1).join('/')}`)];
};
