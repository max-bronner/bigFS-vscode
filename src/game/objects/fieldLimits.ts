export interface FieldLimits {
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  hasSlider?: boolean;
}

interface LimitRule {
  pattern: RegExp;
  limits: FieldLimits;
}

const SECONDS = /(?:seconds|inseconds)$|^buildtime$/;

const NOT_MILLISECONDS =
  /^(?:time|.*notificationtimeout|.*autoscrolltime|.*scrollramptime|.*animationtime|.*conditiontime|.*helptextdelay|backupmindelaytime|unlookpersistduration|triggermodelconditionduration)$/;

const DEGREES =
  /^(?:orientangle|placementviewangle|dispositionangle|frontangle|damagearc|shockwavearc|forcetoppleangle|minkillerangle|maxkillerangle|turretartangle|maxrotationdegrees|amplitude_degrees|blowingthresholddegrees|defaultcamerapitchangle|defaultcamerayawangle|bannertiltangle|shadowsunangle|minforcepitch|maxforcepitch|angleofflow|frontwheelturnangle)$/;

const RADIANS = /^(?:wind.*angle.*|downwindangle)$/;

const UNIT_INTERVAL = /(?:chance|saturation|damping|stiffness)$/;

const LIGHT_INTENSITY = /^intensity$/;
const LIGHT_AMPLITUDE = /^(?:flicker|pulse)amplitude$/;
const LIGHT_FREQUENCY = /^(?:flicker|pulse)frequency$/;

const RULES: readonly LimitRule[] = [
  { pattern: LIGHT_INTENSITY, limits: { min: 0, max: 5, step: 0.1, unit: '×', hasSlider: true } },
  { pattern: LIGHT_AMPLITUDE, limits: { min: 0, max: 1, step: 0.05, hasSlider: true } },
  { pattern: LIGHT_FREQUENCY, limits: { min: 0, max: 20, step: 0.5, unit: '/s', hasSlider: true } },
  { pattern: DEGREES, limits: { min: -360, max: 360, step: 1, unit: '°', hasSlider: true } },
  { pattern: RADIANS, limits: { min: -6.283, max: 6.283, step: 0.01, unit: 'rad', hasSlider: true } },
  { pattern: UNIT_INTERVAL, limits: { min: 0, max: 1, step: 0.05, hasSlider: true } },
  { pattern: SECONDS, limits: { min: 0, step: 0.1, unit: 's' } },
  { pattern: /(?:radius|range|distance)$/, limits: { min: 0, unit: 'units' } },
];

const MILLISECONDS = /(?:timems|delayms|durationms|millis|milliseconds|msec|time|delay|duration|lifetime|interval|timeout|expiration|timer\d*)$/;

export const PERCENT_LIMITS: FieldLimits = { min: 0, max: 100, step: 1, unit: '%', hasSlider: true };

export const getFieldLimits = (keyword: string, isInteger: boolean, schemaType?: string): FieldLimits | undefined => {
  const name = keyword.toLowerCase();
  const step = isInteger ? 1 : 0.1;

  if (schemaType === 'Percent') {
    return PERCENT_LIMITS;
  }

  const rule = RULES.find(({ pattern }) => pattern.test(name));

  if (rule) {
    return { step, ...rule.limits };
  }
  return MILLISECONDS.test(name) && !NOT_MILLISECONDS.test(name) ? { min: 0, step: 10, unit: 'ms' } : undefined;
};
