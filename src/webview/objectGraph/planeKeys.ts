export type GraphLevel = 'overview' | 'detail';

export type KeyRoute = 'history' | 'add' | 'back' | 'search' | 'escape' | 'extendAll' | 'compactAll' | 'plane' | 'none';

export type RoutedKey = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

export const routeKey = (level: GraphLevel, event: RoutedKey, isInPanel = false): KeyRoute => {
  const isCommand = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();

  if (isCommand && (key === 'z' || key === 'y')) {
    return 'history';
  }
  if (event.shiftKey && key === 'a' && !isCommand && !event.altKey) {
    return 'add';
  }
  if (event.altKey && event.key === 'ArrowLeft' && !isCommand && !event.shiftKey) {
    return 'back';
  }
  if ((isCommand && key === 'f' && !event.altKey) || event.key === 'F3') {
    return 'search';
  }
  if (isInPanel) {
    return 'none';
  }
  if (event.key === 'Escape') {
    return 'escape';
  }
  if (level === 'detail' && event.shiftKey && !isCommand && !event.altKey && (key === 'e' || key === 'c')) {
    return key === 'e' ? 'extendAll' : 'compactAll';
  }
  return level === 'detail' ? 'plane' : 'none';
};
