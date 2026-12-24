import { multiplyMatrix4 } from './multiplyMatrix4';
import { cross, dot, normalize, type Vec3 } from './vec3';

export interface CameraLens {
  eye: Vec3;
  towardsEye: Vec3;
  up: Vec3;
  focalLength: number;
  aspect: number;
  near: number;
  far: number;
}

export const composeViewProjection = ({
  eye,
  towardsEye: z,
  up,
  focalLength: f,
  aspect,
  near,
  far,
}: CameraLens): Float32Array => {
  const x = normalize(cross(up, z));
  const y = cross(z, x);
  const view = [
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ];
  const projection = [
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ];
  return multiplyMatrix4(projection, view, new Float32Array(16));
};
