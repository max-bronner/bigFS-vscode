export const followPointer = (move: (event: PointerEvent) => void, end: (event: PointerEvent, isCancelled: boolean) => void) => {
  const stop = (event: PointerEvent) => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', stop);
    document.removeEventListener('pointercancel', stop);
    end(event, event.type === 'pointercancel');
  };

  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);
};
