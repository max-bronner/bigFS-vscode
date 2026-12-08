export type Vector3 = [number, number, number];
export type Quaternion = [number, number, number, number];

export interface RigidTransform {
  t: Vector3;
  q: Quaternion;
}

export const IDENTITY_TRANSFORM: RigidTransform = { t: [0, 0, 0], q: [0, 0, 0, 1] };

export const multiplyQuaternions = (a: Quaternion, b: Quaternion): Quaternion => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export const conjugate = ([x, y, z, w]: Quaternion): Quaternion => [-x, -y, -z, w];

export const normalizeQuaternion = (q: Quaternion): Quaternion => {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);

  return length > 0 ? [q[0] / length, q[1] / length, q[2] / length, q[3] / length] : [0, 0, 0, 1];
};

export const rotateVector = ([x, y, z, w]: Quaternion, v: Vector3): Vector3 => {
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);

  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};

export const composeTransforms = (outer: RigidTransform, inner: RigidTransform): RigidTransform => {
  const r = rotateVector(outer.q, inner.t);

  return { t: [r[0] + outer.t[0], r[1] + outer.t[1], r[2] + outer.t[2]], q: multiplyQuaternions(outer.q, inner.q) };
};

export const invertTransform = ({ t, q }: RigidTransform): RigidTransform => {
  const inverse = conjugate(q);
  const r = rotateVector(inverse, t);

  return { t: [-r[0], -r[1], -r[2]], q: inverse };
};

export const transformPoint = ({ t, q }: RigidTransform, p: Vector3): Vector3 => {
  const r = rotateVector(q, p);

  return [r[0] + t[0], r[1] + t[1], r[2] + t[2]];
};

export const getRotationAngle = (a: Quaternion, b: Quaternion): number => {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  const lengths = Math.hypot(...a) * Math.hypot(...b);

  return lengths > 0 ? 2 * Math.acos(Math.min(1, dot / lengths)) : Math.PI;
};

export const getDistance = (a: Vector3, b: Vector3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export const toMatrix = ({ t, q }: RigidTransform): number[] => {
  const [x, y, z, w] = q;

  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    t[0], t[1], t[2], 1,
  ];
};

export const fromMatrix = (m: readonly number[]): RigidTransform => {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const sy = Math.hypot(m[4], m[5], m[6]) || 1;
  const sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const m00 = m[0] / sx, m10 = m[1] / sx, m20 = m[2] / sx;
  const m01 = m[4] / sy, m11 = m[5] / sy, m21 = m[6] / sy;
  const m02 = m[8] / sz, m12 = m[9] / sz, m22 = m[10] / sz;
  const trace = m00 + m11 + m22;
  let q: Quaternion;

  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);

    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);

    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);

    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);

    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return { t: [m[12], m[13], m[14]], q: normalizeQuaternion(q) };
};
