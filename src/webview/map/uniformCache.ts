export interface UniformCache {
  setInt(location: WebGLUniformLocation | null, value: number): void;
  setFloat(location: WebGLUniformLocation | null, value: number): void;
  setVec(location: WebGLUniformLocation | null, values: ArrayLike<number>): void;
}

export const createUniformCache = (gl: WebGL2RenderingContext): UniformCache => {
  const scalars = new Map<WebGLUniformLocation, number>();
  const vectors = new Map<WebGLUniformLocation, Float32Array>();

  const isScalarHeld = (location: WebGLUniformLocation, value: number) => {
    if (scalars.get(location) === value) {
      return true;
    }
    scalars.set(location, value);
    return false;
  };

  return {
    setInt(location, value) {
      if (location && !isScalarHeld(location, value)) {
        gl.uniform1i(location, value);
      }
    },
    setFloat(location, value) {
      if (location && !isScalarHeld(location, Math.fround(value))) {
        gl.uniform1f(location, value);
      }
    },
    setVec(location, values) {
      if (!location) {
        return;
      }

      let held = vectors.get(location);
      let isHeld = !!held && held.length === values.length;

      for (let at = 0; isHeld && at < values.length; at++) {
        isHeld = held![at] === Math.fround(values[at]);
      }
      if (isHeld) {
        return;
      }
      if (!held || held.length !== values.length) {
        held = new Float32Array(values.length);
        vectors.set(location, held);
      }
      held.set(values);
      if (values.length === 2) {
        gl.uniform2fv(location, held);
      } else if (values.length === 3) {
        gl.uniform3fv(location, held);
      } else {
        gl.uniform4fv(location, held);
      }
    },
  };
};
