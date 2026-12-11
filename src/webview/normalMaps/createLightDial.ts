import { l10n } from '../../core/l10n';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { element } from '../shared/element';
import { getLightAt } from './getLightAt';

export interface LightDial {
  element: HTMLCanvasElement;
  show(light: Vec3): void;
}

const DIAL_SIZE = 64;

export const createLightDial = (onMove: (light: Vec3) => void): LightDial => {
  const canvas = element('canvas', undefined, 'light-dial');
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  let shown: Vec3 = [0, 0, 1];

  canvas.width = DIAL_SIZE * ratio;
  canvas.height = DIAL_SIZE * ratio;
  canvas.style.width = `${DIAL_SIZE}px`;
  canvas.style.height = `${DIAL_SIZE}px`;
  canvas.title = l10n.t('Where the light comes from: drag to move it');

  const draw = () => {
    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }
    const half = canvas.width / 2;
    const radius = half - 3 * ratio;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'rgba(0, 0, 0, 0.45)';
    context.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    context.lineWidth = ratio;
    context.beginPath();
    context.arc(half, half, radius, 0, Math.PI * 2);
    context.fill();
    context.stroke();
    context.beginPath();
    context.moveTo(half - radius, half);
    context.lineTo(half + radius, half);
    context.moveTo(half, half - radius);
    context.lineTo(half, half + radius);
    context.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    context.stroke();

    const x = half + shown[0] * radius;
    const y = half - shown[1] * radius;

    context.beginPath();
    context.moveTo(half, half);
    context.lineTo(x, y);
    context.strokeStyle = 'rgba(255, 220, 120, 0.8)';
    context.stroke();
    context.beginPath();
    context.arc(x, y, 5 * ratio, 0, Math.PI * 2);
    context.fillStyle = '#ffdc78';
    context.fill();
  };

  const move = (event: PointerEvent) => {
    shown = getLightAt(event.clientX, event.clientY, canvas.getBoundingClientRect());
    draw();
    onMove(shown);
  };

  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    canvas.setPointerCapture(event.pointerId);
    move(event);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (canvas.hasPointerCapture(event.pointerId)) {
      move(event);
    }
  });
  draw();

  return {
    element: canvas,
    show: (light) => {
      shown = light;
      draw();
    },
  };
};
