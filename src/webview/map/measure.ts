import { l10n } from '../../core/l10n';

export interface Measurement {
  distance: number;
  rise: number;
  length: number;
  slope: number;
}

export const measure = (
  from: readonly [number, number],
  to: readonly [number, number],
  groundHeight: (x: number, y: number) => number,
): Measurement => {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const rise = groundHeight(to[0], to[1]) - groundHeight(from[0], from[1]);

  return {
    distance,
    rise,
    length: Math.hypot(distance, rise),
    slope: distance > 0 ? (Math.atan2(rise, distance) * 180) / Math.PI : 0,
  };
};

export const formatMeasurement = ({ distance, rise, slope }: Measurement): string =>
  l10n.t('{0} · height {1}{2} · {3}°', distance.toFixed(1), rise >= 0 ? '+' : '−', Math.abs(rise).toFixed(1), Math.abs(slope).toFixed(1));
