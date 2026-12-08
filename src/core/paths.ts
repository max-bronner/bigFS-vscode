const lastExtension = (name: string): string => {
  const dotIndex = name.lastIndexOf('.');
  return dotIndex <= 0 || name === '..' ? '' : name.slice(dotIndex);
};

export const getParentPath = (nodePath: string): string => {
  const separatorIndex = nodePath.lastIndexOf('/');

  return separatorIndex < 0 ? '' : nodePath.slice(0, separatorIndex);
};

export const getFileName = (nodePath: string): string =>
  nodePath.slice(nodePath.lastIndexOf('/') + 1);

export const resolveRelativePath = (filePath: string, relativePath: string): string => {
  const resolved: string[] = [];

  for (const segment of [...filePath.split('/').slice(0, -1), ...relativePath.split(/[\\/]/)]) {
    if (segment === '..') {
      resolved.pop();
    } else if (segment && segment !== '.') {
      resolved.push(segment);
    }
  }
  return resolved.join('/');
};

export const splitPath = (nodePath: string): string[] =>
  nodePath.split('/').filter((segment) => segment.length);

export const isPathBelow = (nodePath: string, ancestorPath: string): boolean =>
  nodePath === ancestorPath || nodePath.startsWith(`${ancestorPath}/`);

export const isDiskPathBelow = (
  diskPath: string,
  directoryPath: string,
  ignoreCase = process.platform === 'win32',
): boolean => {
  const normalize = (value: string): string => {
    const slashed = value.replace(/\\/g, '/').replace(/\/+$/, '');

    return ignoreCase ? slashed.toLowerCase() : slashed;
  };

  return isPathBelow(normalize(diskPath), normalize(directoryPath));
};

export const isContainedPath = (entryPath: string): boolean => {
  const segments = entryPath.split(/[\\/]/);

  return (
    segments[0] !== '' &&
    !/^[a-z]:$/i.test(segments[0]) &&
    !segments.includes('..')
  );
};

export const movePath = (
  nodePath: string,
  sourcePath: string,
  targetPath: string,
): string =>
  nodePath === sourcePath
    ? targetPath
    : `${targetPath}${nodePath.slice(sourcePath.length)}`;

export const getAvailableName = (
  takenNames: Iterable<string>,
  name: string,
): string => {
  const taken = new Set(
    Array.from(takenNames, (takenName) => takenName.toLowerCase()),
  );

  if (!taken.has(name.toLowerCase())) {
    return name;
  }

  const extension = lastExtension(name);
  const baseName = name.slice(0, name.length - extension.length);

  let availableName = `${baseName} copy${extension}`;
  let copyNumber = 2;

  while (taken.has(availableName.toLowerCase())) {
    availableName = `${baseName} copy ${copyNumber}${extension}`;
    copyNumber += 1;
  }

  return availableName;
};
