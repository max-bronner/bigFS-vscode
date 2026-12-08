import { readFileSync } from 'fs';
import Module from 'module';
import path from 'path';
import { l10n } from '../../core/l10n';

type Loader = (request: string, ...rest: unknown[]) => unknown;

interface CompiledModule {
  _compile(source: string, filename: string): unknown;
}

type ExtensionLoader = (module: CompiledModule, filename: string) => void;

const ENGLISH_L10N = { bundle: undefined, t: l10n.t };

const withL10n = (vscode: unknown): unknown => {
  if (typeof vscode === 'object' && vscode !== null && !('l10n' in vscode)) {
    Object.defineProperty(vscode, 'l10n', { value: ENGLISH_L10N, enumerable: true, configurable: true });
  }
  return vscode;
};

const OUT_ROOT = path.resolve(__dirname, '..', '..');
const TESTS = path.join(OUT_ROOT, 'test');

const sources = new Map<string, string>();

export const requireWithVscode = <T>(vscode: unknown, load: () => T): T => {
  const internals = Module as unknown as { _load: Loader; _extensions: Record<string, ExtensionLoader> };
  const original = internals._load;
  const loadJs = internals._extensions['.js'];
  const cache = require.cache;
  const kept = { ...cache };
  const isOwnModule = (key: string) => key.startsWith(OUT_ROOT) && !key.startsWith(TESTS);

  for (const key of Object.keys(cache).filter(isOwnModule)) {
    delete cache[key];
  }
  const stub = withL10n(vscode);

  internals._load = (request, ...rest) =>
    request === 'vscode' ? stub : original.call(Module, request, ...rest);
  internals._extensions['.js'] = (module, filename) => {
    if (!isOwnModule(filename)) {
      return loadJs(module, filename);
    }
    if (!sources.has(filename)) {
      sources.set(filename, readFileSync(filename, 'utf8'));
    }
    module._compile(sources.get(filename)!, filename);
  };
  try {
    return load();
  } finally {
    internals._load = original;
    internals._extensions['.js'] = loadJs;
    for (const key of Object.keys(cache).filter(isOwnModule)) {
      delete cache[key];
    }
    Object.assign(cache, kept);
  }
};
