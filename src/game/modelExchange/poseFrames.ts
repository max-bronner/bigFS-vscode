import type { Quaternion, RigidTransform, Vector3 } from '../../core/rigidTransform';

export interface PoseFrames {
  frameCount: number;
  pivotCount: number;
  values: Float64Array;
}

const WIDTH = 7;

export const packPoses = (frameCount: number, pivotCount: number, poseAt: (frame: number) => readonly RigidTransform[]): PoseFrames => {
  const values = new Float64Array(frameCount * pivotCount * WIDTH);

  for (let frame = 0; frame < frameCount; frame++) {
    const poses = poseAt(frame);

    for (let pivot = 0; pivot < pivotCount; pivot++) {
      const { t, q } = poses[pivot];
      const at = (frame * pivotCount + pivot) * WIDTH;

      values[at] = t[0];
      values[at + 1] = t[1];
      values[at + 2] = t[2];
      values[at + 3] = q[0];
      values[at + 4] = q[1];
      values[at + 5] = q[2];
      values[at + 6] = q[3];
    }
  }
  return { frameCount, pivotCount, values };
};

export const readPose = ({ pivotCount, values }: PoseFrames, frame: number, pivot: number): RigidTransform => {
  const at = (frame * pivotCount + pivot) * WIDTH;

  return {
    t: [values[at], values[at + 1], values[at + 2]] as Vector3,
    q: [values[at + 3], values[at + 4], values[at + 5], values[at + 6]] as Quaternion,
  };
};

export const readFramePoses = (poses: PoseFrames, frame: number): RigidTransform[] =>
  Array.from({ length: poses.pivotCount }, (_value, pivot) => readPose(poses, frame, pivot));
