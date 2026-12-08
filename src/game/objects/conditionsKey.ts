export const MAX_CONDITIONS = 32;

export const toConditionsKey = (conditions: readonly string[]): string =>
  [...new Set(conditions.slice(0, MAX_CONDITIONS).map((condition) => condition.toUpperCase()))].sort().join(' ');
