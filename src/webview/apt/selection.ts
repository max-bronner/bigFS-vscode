import { isWithin, parentPath } from './focus';
import type { Instance } from './instance';
import type { Player } from './player';
import { state } from './state';

let picked: () => void = () => {};

export const onStagePick = (show: () => void): void => {
  picked = show;
};

export const notifyPick = (): void => picked();

export const getSelectedPaths = (): string[] => {
  const { inspected, multi } = state;

  if (inspected === undefined) {
    return [];
  }
  return multi?.primary === inspected ? multi.paths : [inspected];
};

export const setSelection = (paths: string[]): void => {
  const [primary] = paths;

  state.inspected = primary;
  state.multi = paths.length > 1 ? { primary, paths } : undefined;
};

export const toggleSelection = (path: string): void => {
  const paths = getSelectedPaths().filter((each) => parentPath(each) === parentPath(path));

  setSelection(paths.includes(path) ? paths.filter((each) => each !== path) : [...paths, path]);
};

const isAtOrIn = (path: string, paths: ReadonlySet<string>): boolean =>
  [...paths].some((each) => isWithin(path, each));

export const isHidden = (path: string): boolean => isAtOrIn(path, state.hidden);

export const isLocked = (path: string): boolean => isAtOrIn(path, state.locked);

export const isPickable = (path: string): boolean => !isHidden(path) && !isLocked(path);

export const isOnTimeline = (instance: Instance | undefined): instance is Instance =>
  !!instance?.parent &&
  instance.parent.movie === state.movie &&
  ['sprite', 'movie'].includes(instance.parent.character?.type ?? '') &&
  instance.matrixItem !== undefined;

export const getDepth = (instance: Instance): number =>
  Number(instance.path.slice(instance.path.lastIndexOf('/') + 1));

export const findTargetTimeline = (player: Player): Instance | undefined => {
  const target = (state.entered !== undefined && player.find(state.entered)) || player.root;

  return target.movie === state.movie && ['sprite', 'movie'].includes(target.character?.type ?? '') ? target : undefined;
};

export const getEditableSelection = (player: Player): Instance[] => {
  const found = getSelectedPaths()
    .filter((path) => !isLocked(path) && path !== state.entered)
    .map((path) => player.find(path))
    .filter((each) => isOnTimeline(each));
  const parent = found[0]?.parent;

  return found.filter((each) => each.parent === parent).sort((a, b) => getDepth(a) - getDepth(b));
};
