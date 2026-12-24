export interface CanvasTheme {
  background: string;
  foreground: string;
  muted: string;
  faint: string;
  accent: string;
  selection: string;
  error: string;
  yellow: string;
  green: string;
  blue: string;
}

const FALLBACK = { background: '#1f1f1f', foreground: '#cccccc', accent: '#0078d4', error: '#f85149', yellow: '#cca700', green: '#89d185', blue: '#3794ff' };

export const withAlpha = (colour: string, alpha: number): string => {
  const hex = colour.trim().match(/^#([0-9a-f]{3,8})$/i)?.[1];
  let channels: number[] | undefined;

  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex;

    channels = [0, 2, 4, 6].map((at) => (at < full.length ? parseInt(full.slice(at, at + 2), 16) : 255));
    channels[3] /= 255;
  } else {
    const parts = colour.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number);

    channels = parts && parts.length >= 3 ? [parts[0], parts[1], parts[2], parts[3] ?? 1] : undefined;
  }
  if (!channels || channels.some((value) => Number.isNaN(value))) {
    return colour;
  }
  return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${Math.round(channels[3] * alpha * 1000) / 1000})`;
};

let cached: CanvasTheme | undefined;
const listeners = new Set<() => void>();

export const readCanvasTheme = (): CanvasTheme => {
  if (cached) {
    return cached;
  }

  const style = getComputedStyle(document.body);
  const read = (name: string, fallback: string) => style.getPropertyValue(`--vscode-${name}`).trim() || fallback;
  const foreground = read('foreground', FALLBACK.foreground);
  const accent = read('focusBorder', FALLBACK.accent);

  cached = {
    background: read('editor-background', FALLBACK.background),
    foreground,
    muted: withAlpha(foreground, 0.55),
    faint: withAlpha(foreground, 0.12),
    accent,
    selection: withAlpha(accent, 0.25),
    error: read('errorForeground', FALLBACK.error),
    yellow: read('charts-yellow', FALLBACK.yellow),
    green: read('charts-green', FALLBACK.green),
    blue: read('charts-blue', FALLBACK.blue),
  };
  return cached;
};

export const onThemeChange = (redraw: () => void): (() => void) => {
  listeners.add(redraw);
  return () => listeners.delete(redraw);
};

if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
  const observer = new MutationObserver(() => {
    cached = undefined;
    listeners.forEach((redraw) => redraw());
  });

  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
