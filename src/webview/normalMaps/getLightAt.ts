import type { Vec3 } from '../../formats/w3d/w3dPose';

export const getLightAt = (x: number, y: number, box: { left: number; top: number; width: number; height: number }): Vec3 => {
  const radius = Math.max(1, Math.min(box.width, box.height) / 2);
  const across = Math.max(-1, Math.min(1, (x - box.left - box.width / 2) / radius));
  const up = Math.max(-1, Math.min(1, (box.top + box.height / 2 - y) / radius));
  const out = Math.sqrt(Math.max(0.05, 1 - across * across - up * up));
  const length = Math.hypot(across, up, out);

  return [across / length, up / length, out / length];
};
