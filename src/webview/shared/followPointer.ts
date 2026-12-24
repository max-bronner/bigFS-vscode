export interface PointerCapture {
  element: HTMLElement;
  pointerId: number;
}

export const followPointer = (move: (event: PointerEvent) => void, end: (event: PointerEvent, isCancelled: boolean) => void, capture?: PointerCapture) => {
  const stop = (event: PointerEvent) => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', stop);
    document.removeEventListener('pointercancel', stop);
    capture?.element.removeEventListener('lostpointercapture', stop);
    end(event, event.type !== 'pointerup');
  };

  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);
  if (capture) {
    capture.element.setPointerCapture(capture.pointerId);
    capture.element.addEventListener('lostpointercapture', stop);
  }
};
