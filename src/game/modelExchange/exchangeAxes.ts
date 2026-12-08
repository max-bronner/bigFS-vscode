import type { Quaternion, RigidTransform, Vector3 } from '../../core/rigidTransform';

export const toGltfVector = ([x, y, z]: readonly number[]): Vector3 => [x, z, -y];

export const fromGltfVector = ([x, y, z]: readonly number[]): Vector3 => [x, -z, y];

export const toGltfQuaternion = ([x, y, z, w]: readonly number[]): Quaternion => [x, z, -y, w];

export const fromGltfQuaternion = ([x, y, z, w]: readonly number[]): Quaternion => [x, -z, y, w];

export const toGltfTransform = ({ t, q }: RigidTransform): RigidTransform => ({ t: toGltfVector(t), q: toGltfQuaternion(q) });

export const fromGltfTransform = ({ t, q }: RigidTransform): RigidTransform => ({ t: fromGltfVector(t), q: fromGltfQuaternion(q) });

export const toGltfVectors = (values: ArrayLike<number>): Float64Array => {
  const out = new Float64Array(values.length);

  for (let at = 0; at + 2 < values.length; at += 3) {
    out[at] = values[at];
    out[at + 1] = values[at + 2];
    out[at + 2] = -values[at + 1];
  }
  return out;
};

export const fromGltfVectors = (values: ArrayLike<number>): Float64Array => {
  const out = new Float64Array(values.length);

  for (let at = 0; at + 2 < values.length; at += 3) {
    out[at] = values[at];
    out[at + 1] = -values[at + 2];
    out[at + 2] = values[at + 1];
  }
  return out;
};
