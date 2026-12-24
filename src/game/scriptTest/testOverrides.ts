import type { MapScriptCall } from '../../formats/map/mapFile';

export type TestSwitch = 'auto' | 'true' | 'false';

export interface TestScriptId {
  slot: number;
  name: string;
}

export interface TestOverride {
  signature: string;
  script?: TestScriptId;
  value: TestSwitch;
}

export interface TestOverrides {
  get(script: TestScriptId, signature: string, isSimulated: boolean): TestSwitch;
  set(script: TestScriptId, signature: string, value: TestSwitch, isAll: boolean, isSimulated: boolean): void;
  isShared(script: TestScriptId, signature: string): boolean;
  list(): TestOverride[];
  remove(override: TestOverride): void;
  clear(): void;
}

export const toSignature = (call: MapScriptCall): string => `${call.name}(${call.parameters.join('|')})`;

export const getStartSwitch = (isSimulated: boolean): TestSwitch => (isSimulated ? 'auto' : 'false');

export const createTestOverrides = (): TestOverrides => {
  const shared = new Map<string, TestOverride>();
  const own = new Map<string, TestOverride>();
  const toKey = (script: TestScriptId, signature: string) => `${script.slot}\n${script.name}\n${signature}`;

  return {
    get: (script, signature, isSimulated) => (own.get(toKey(script, signature)) ?? shared.get(signature))?.value ?? getStartSwitch(isSimulated),
    set(script, signature, value, isAll, isSimulated) {
      const start = getStartSwitch(isSimulated);

      own.delete(toKey(script, signature));
      if (isAll) {
        if (value === start) {
          shared.delete(signature);
        } else {
          shared.set(signature, { signature, value });
        }
      } else if (value !== (shared.get(signature)?.value ?? start)) {
        own.set(toKey(script, signature), { signature, script: { slot: script.slot, name: script.name }, value });
      }
    },
    isShared: (script, signature) => !own.has(toKey(script, signature)) && shared.has(signature),
    list: () => [...shared.values(), ...own.values()],
    remove(override) {
      if (override.script) {
        own.delete(toKey(override.script, override.signature));
      } else {
        shared.delete(override.signature);
      }
    },
    clear() {
      shared.clear();
      own.clear();
    },
  };
};
