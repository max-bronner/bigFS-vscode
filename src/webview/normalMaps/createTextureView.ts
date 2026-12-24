import { l10n } from '../../core/l10n';
import type { RgbaImage } from '../../formats/texture/textureTools';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import type { NormalMapConvention } from '../../game/normalMaps/normalMapConventions';
import { element } from '../shared/element';
import { getLightAt } from './getLightAt';

export type TextureViewMode = 'texture' | 'normalMap' | 'lit';

export interface TextureView {
  element: HTMLElement;
  isDrawn: boolean;
  setMode(mode: TextureViewMode): void;
  setDiffuse(image: RgbaImage | undefined): void;
  setResult(image: RgbaImage, convention: NormalMapConvention): void;
  setBefore(image: RgbaImage | undefined, isDiffuse: boolean): void;
  setLabels(before: string, after: string): void;
  setComparing(isComparing: boolean): void;
  setTiled(isTiled: boolean): void;
  zoomTo(zoom: 'fit' | number, around?: { x: number; y: number }): void;
  getZoom(): number;
  isFitted(): boolean;
  setLight(light: Vec3): void;
}

export interface TextureViewEvents {
  onLightMoved(light: Vec3): void;
  onZoomed(percent: number): void;
}

const VERTEX = `
attribute vec2 corner;
void main() {
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
uniform sampler2D diffuse;
uniform sampler2D afterMap;
uniform sampler2D beforeMap;
uniform int mode;
uniform bool beforeIsDiffuse;
uniform bool greenUp;
uniform bool blueIsNormal;
uniform bool comparing;
uniform vec3 light;
uniform vec2 canvasSize;
uniform vec2 centre;
uniform vec2 scale;
uniform float repeat;
uniform float split;

vec3 shade(vec4 texel, vec3 base) {
  vec3 tilt = texel.xyz * 2.0 - 1.0;
  float y = greenUp ? tilt.y : -tilt.y;
  float z = blueIsNormal ? tilt.z : sqrt(max(1.0 - dot(tilt.xy, tilt.xy), 0.0));
  vec3 normal = normalize(vec3(tilt.x, y, z));
  float lambert = max(dot(normal, light), 0.0);
  float mask = blueIsNormal ? 1.0 : texel.z;
  vec3 halfway = normalize(light + vec3(0.0, 0.0, 1.0));
  float highlight = lambert > 0.0 ? pow(max(dot(normal, halfway), 0.0), 48.0) * 0.35 * mask : 0.0;
  return base * (0.2 + 0.8 * lambert) + highlight;
}

void main() {
  vec2 pixel = vec2(gl_FragCoord.x, canvasSize.y - gl_FragCoord.y);
  vec2 tiled = centre + (pixel - canvasSize * 0.5) / scale;

  if (tiled.x < 0.0 || tiled.y < 0.0 || tiled.x >= repeat || tiled.y >= repeat) {
    float check = mod(floor(pixel.x / 16.0) + floor(pixel.y / 16.0), 2.0);
    gl_FragColor = vec4(vec3(0.16 + 0.03 * check), 1.0);
    return;
  }
  vec2 uv = fract(tiled);
  bool isBefore = comparing && pixel.x < split;
  vec4 base = texture2D(diffuse, uv);
  vec4 after = texture2D(afterMap, uv);
  vec4 before = texture2D(beforeMap, uv);

  if (mode == 0) {
    gl_FragColor = vec4(base.rgb, 1.0);
  } else if (mode == 1) {
    vec3 shown = isBefore ? (beforeIsDiffuse ? base.rgb : before.rgb) : after.rgb;
    gl_FragColor = vec4(shown, 1.0);
  } else {
    gl_FragColor = vec4(shade(isBefore ? before : after, base.rgb), 1.0);
  }
}`;

const MODES: Record<TextureViewMode, number> = { texture: 0, normalMap: 1, lit: 2 };
const GREY: RgbaImage = { width: 1, height: 1, pixels: Uint8Array.of(160, 160, 160, 255) };
const FLAT: RgbaImage = { width: 1, height: 1, pixels: Uint8Array.of(128, 128, 255, 255) };
const WHEEL_STEP = 1.15;
export const MIN_ZOOM = 1 / 64;
export const MAX_ZOOM = 64;
const FIT_SHARE = 0.96;

const compile = (gl: WebGLRenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)!;

  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
};

export const createTextureView = (events: TextureViewEvents): TextureView => {
  const root = element('div', undefined, 'texture-view');
  const canvas = element('canvas');
  const handle = element('div', undefined, 'wipe');
  const beforeLabel = element('span', undefined, 'wipe-label before');
  const afterLabel = element('span', undefined, 'wipe-label after');
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false }) ?? undefined;
  let mode: TextureViewMode = 'lit';
  let isComparing = false;
  let isTiled = false;
  let split = 0.5;
  let light: Vec3 = [-0.45, 0.55, 0.7];
  let size = { width: 1, height: 1 };
  let zoom: number | 'fit' = 'fit';
  let centre = { x: 0.5, y: 0.5 };
  let frame = 0;

  root.append(canvas, handle, beforeLabel, afterLabel);
  canvas.style.touchAction = 'none';

  const getRepeat = () => (isTiled ? 2 : 1);
  const getFitZoom = () =>
    (FIT_SHARE * Math.min(canvas.clientWidth / (size.width * getRepeat()), canvas.clientHeight / (size.height * getRepeat()))) || 1;
  const getZoom = () => (zoom === 'fit' ? getFitZoom() : zoom);

  const showWipe = () => {
    const isShown = isComparing && mode !== 'texture';

    handle.hidden = !isShown;
    beforeLabel.hidden = !isShown;
    afterLabel.hidden = !isShown;
    handle.style.left = `${split * 100}%`;
  };

  const requestDraw = () => {
    frame ||= requestAnimationFrame(draw);
  };

  let uniform: (name: string) => WebGLUniformLocation | null = () => null;
  let write: (unit: number, image: RgbaImage) => void = () => undefined;

  function draw() {
    frame = 0;
    if (!gl) {
      return;
    }
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const pixelsPerTexel = getZoom() * ratio;

    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniform('canvasSize'), width, height);
    gl.uniform2f(uniform('centre'), centre.x, centre.y);
    gl.uniform2f(uniform('scale'), pixelsPerTexel * size.width, pixelsPerTexel * size.height);
    gl.uniform1f(uniform('repeat'), getRepeat());
    gl.uniform1f(uniform('split'), split * width);
    gl.uniform1i(uniform('comparing'), isComparing ? 1 : 0);
    gl.uniform1i(uniform('mode'), MODES[mode]);
    gl.uniform3fv(uniform('light'), light);
    for (const unit of [0, 1, 2]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, pixelsPerTexel >= 2 ? gl.NEAREST : gl.LINEAR);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  if (gl) {
    const program = gl.createProgram()!;

    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.of(-1, -1, 1, -1, -1, 1, 1, 1), gl.STATIC_DRAW);

    const corner = gl.getAttribLocation(program, 'corner');

    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    uniform = (name) => gl.getUniformLocation(program, name);

    const textures = [0, 1, 2].map((unit) => {
      const texture = gl.createTexture()!;

      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    });

    write = (unit, { width, height, pixels }) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    };
    gl.uniform1i(uniform('diffuse'), 0);
    gl.uniform1i(uniform('afterMap'), 1);
    gl.uniform1i(uniform('beforeMap'), 2);
    write(0, GREY);
    write(1, FLAT);
    write(2, FLAT);
  }

  const setZoom = (next: number, atX = canvas.clientWidth / 2, atY = canvas.clientHeight / 2) => {
    const before = getZoom();
    const after = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
    const offsetX = atX - canvas.clientWidth / 2;
    const offsetY = atY - canvas.clientHeight / 2;

    centre = {
      x: centre.x + offsetX / (before * size.width) - offsetX / (after * size.width),
      y: centre.y + offsetY / (before * size.height) - offsetY / (after * size.height),
    };
    zoom = after;
    events.onZoomed(Math.round(after * 100));
    requestDraw();
  };

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();

      setZoom(getZoom() * (event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP), event.clientX - box.left, event.clientY - box.top);
    },
    { passive: false },
  );

  let drag: { kind: 'pan' | 'light'; x: number; y: number } | undefined;

  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    drag = { kind: mode === 'lit' && event.button === 0 && !event.altKey ? 'light' : 'pan', x: event.clientX, y: event.clientY };
    if (drag.kind === 'light') {
      light = getLightAt(event.clientX, event.clientY, canvas.getBoundingClientRect());
      events.onLightMoved(light);
      requestDraw();
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag || !canvas.hasPointerCapture(event.pointerId)) {
      return;
    }
    if (drag.kind === 'light') {
      light = getLightAt(event.clientX, event.clientY, canvas.getBoundingClientRect());
      events.onLightMoved(light);
    } else {
      const current = getZoom();

      centre = {
        x: centre.x - (event.clientX - drag.x) / (current * size.width),
        y: centre.y - (event.clientY - drag.y) / (current * size.height),
      };
      drag = { ...drag, x: event.clientX, y: event.clientY };
    }
    requestDraw();
  });
  canvas.addEventListener('pointerup', () => (drag = undefined));
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('dblclick', () => {
    zoom = 'fit';
    centre = { x: getRepeat() / 2, y: getRepeat() / 2 };
    events.onZoomed(Math.round(getFitZoom() * 100));
    requestDraw();
  });

  handle.addEventListener('pointerdown', (event) => {
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (handle.hasPointerCapture(event.pointerId)) {
      const box = root.getBoundingClientRect();

      split = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
      showWipe();
      requestDraw();
    }
  });
  handle.title = l10n.t('Drag to move the wipe');

  new ResizeObserver(() => {
    if (zoom === 'fit') {
      events.onZoomed(Math.round(getFitZoom() * 100));
    }
    requestDraw();
  }).observe(root);
  showWipe();

  return {
    element: root,
    isDrawn: !!gl,
    setMode: (next) => {
      mode = next;
      canvas.style.cursor = mode === 'lit' ? 'crosshair' : 'grab';
      showWipe();
      requestDraw();
    },
    setDiffuse: (image) => {
      write(0, image ?? GREY);
      requestDraw();
    },
    setResult: (image, convention) => {
      const isNewSize = image.width !== size.width || image.height !== size.height;

      size = { width: image.width, height: image.height };
      write(1, image);
      gl?.uniform1i(uniform('greenUp'), convention.greenUp ? 1 : 0);
      gl?.uniform1i(uniform('blueIsNormal'), convention.blueIsNormal ? 1 : 0);
      if (isNewSize && zoom === 'fit') {
        events.onZoomed(Math.round(getFitZoom() * 100));
      }
      requestDraw();
    },
    setBefore: (image, isDiffuse) => {
      write(2, image ?? FLAT);
      gl?.uniform1i(uniform('beforeIsDiffuse'), isDiffuse ? 1 : 0);
      requestDraw();
    },
    setLabels: (before, after) => {
      beforeLabel.textContent = before;
      afterLabel.textContent = after;
    },
    setComparing: (next) => {
      isComparing = next;
      showWipe();
      requestDraw();
    },
    setTiled: (next) => {
      isTiled = next;
      zoom = 'fit';
      centre = { x: getRepeat() / 2, y: getRepeat() / 2 };
      events.onZoomed(Math.round(getFitZoom() * 100));
      requestDraw();
    },
    getZoom,
    isFitted: () => zoom === 'fit',
    zoomTo: (next, around) => {
      if (next === 'fit') {
        zoom = 'fit';
        centre = { x: getRepeat() / 2, y: getRepeat() / 2 };
        events.onZoomed(Math.round(getFitZoom() * 100));
        requestDraw();
      } else if (around) {
        const box = canvas.getBoundingClientRect();

        setZoom(next, around.x - box.left, around.y - box.top);
      } else {
        setZoom(next);
      }
    },
    setLight: (next) => {
      light = next;
      requestDraw();
    },
  };
};
