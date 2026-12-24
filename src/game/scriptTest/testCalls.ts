import type { MapScriptCall } from '../../formats/map/mapFile';

export const readCallValues = (call: MapScriptCall) => {
  const stored = call.record?.values;

  return {
    text: (at: number): string => stored?.[at]?.text || (call.parameters[at] ?? ''),
    int: (at: number): number => (stored?.[at] ? stored[at].int : Math.trunc(Number(call.parameters[at]) || 0)),
    real: (at: number): number => (stored?.[at] ? stored[at].real : Number(call.parameters[at]) || 0),
    position: (at: number): [number, number, number] | undefined => stored?.[at]?.position,
  };
};

export type CallValues = ReturnType<typeof readCallValues>;

export const compareScriptValues = (left: number, comparison: number, right: number): boolean =>
  [left < right, left <= right, left === right, left >= right, left > right, left !== right][comparison] ?? false;
