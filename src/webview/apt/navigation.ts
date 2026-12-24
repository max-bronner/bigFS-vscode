import { isWithin, parentPath } from './focus';
import type { Instance } from './instance';
import type { LayerRow } from './layerRows';
import type { Target } from './movieIndex';
import { currentPlayer, goToFrame, play, render, view } from './stage';
import { state } from './state';

export interface NavigationHost {
  refresh(): void;
  showCharacter(id: number): void;
  inspectMode(): void;
}

let host: NavigationHost = { refresh: () => {}, showCharacter: () => {}, inspectMode: () => {} };

export const setNavigationHost = (next: NavigationHost): void => {
  host = next;
};

const CONTAINERS = ['sprite', 'movie', 'button'];

export const showCharacterAlone = (id: number): void => host.showCharacter(id);

export const getScope = (): Instance | undefined =>
  state.entered && !view.interact ? currentPlayer().find(state.entered) : undefined;

const apply = () => {
  host.refresh();
  render();
};

export const selectPath = (path: string | undefined): void => {
  if (path !== undefined && state.entered && !isWithin(path, state.entered)) {
    state.entered = undefined;
  }
  state.inspected = path;
  apply();
};

export const revealRow = ({ path, steps }: NonNullable<LayerRow['reveal']>): void => {
  host.inspectMode();
  play(false);
  for (const step of steps) {
    const instance = currentPlayer().find(step.path);

    if (!instance) {
      break;
    }
    if (step.state !== undefined) {
      currentPlayer().force(instance, step.state);
    } else if (step.path === '') {
      goToFrame(step.frame!);
    } else {
      currentPlayer().goTo(instance, step.frame!, false);
    }
  }
  selectPath(currentPlayer().find(path) ? path : undefined);
};

export const enterPath = (path: string): void => {
  const instance = currentPlayer().find(path);

  if (!instance?.parent || !CONTAINERS.includes(instance.character?.type ?? '')) {
    return;
  }
  host.inspectMode();
  state.entered = path;
  state.inspected = path;
  apply();
};

export const goBack = (): void => {
  if (state.inspected !== undefined && state.inspected !== state.entered) {
    state.inspected = state.entered;
  } else if (state.entered) {
    const outer = parentPath(state.entered);

    state.inspected = state.entered;
    state.entered = outer || undefined;
  } else if (state.inspected !== undefined) {
    state.inspected = undefined;
  } else if (state.selected !== 0) {
    host.showCharacter(0);
    return;
  }
  apply();
};

export const goToScope = (path: string): void => {
  state.entered = path || undefined;
  state.inspected = path || undefined;
  apply();
};

const FLASH_MS = 1600;
let flashTimer: ReturnType<typeof setTimeout> | undefined;

const flash = (path: string) => {
  clearTimeout(flashTimer);
  state.flash = path;
  flashTimer = setTimeout(() => {
    state.flash = undefined;
    render();
  }, FLASH_MS);
};

export const jumpTo = (target: Target): boolean => {
  host.inspectMode();
  play(false);
  if (state.selected !== 0) {
    host.showCharacter(0);
    play(false);
  }
  state.entered = undefined;
  state.inspected = undefined;

  let path = '';

  for (const [index, step] of target.chain.entries()) {
    if (index === 0) {
      goToFrame(step.frame);
    } else {
      const parent = currentPlayer().find(path);

      if (!parent) {
        break;
      }
      currentPlayer().goTo(parent, step.frame, false);
    }
    path += `/${step.key}`;
  }

  const found = currentPlayer().find(path);

  if (found && target.frame !== undefined) {
    if (path) {
      currentPlayer().goTo(found, target.frame, false);
    } else {
      goToFrame(target.frame);
    }
  }
  if (found && path) {
    const outer = parentPath(path);

    state.entered = outer || undefined;
    state.inspected = path;
    flash(path);
  }
  apply();
  return !!found;
};
