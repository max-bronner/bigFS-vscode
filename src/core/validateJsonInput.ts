import { isRecord } from './isRecord';

export interface JsonInputSchema {
  type: 'object';
  properties: Record<string, JsonPropertySchema>;
  required?: readonly string[];
  additionalProperties?: false;
}

export interface JsonScalarSchema {
  type: 'string' | 'integer' | 'number' | 'boolean';
  description?: string;
  enum?: readonly string[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}

export interface JsonArraySchema {
  type: 'array';
  description?: string;
  items: JsonPropertySchema;
  minItems?: number;
  maxItems?: number;
}

export interface JsonObjectSchema extends JsonInputSchema {
  description?: string;
}

export type JsonPropertySchema = JsonScalarSchema | JsonArraySchema | JsonObjectSchema;

const describeType = (property: JsonScalarSchema): string =>
  property.enum
    ? `one of ${property.enum.map((value) => JSON.stringify(value)).join(', ')}`
    : property.type === 'integer'
      ? 'a whole number'
      : `a ${property.type}`;

const checkScalar = (name: string, property: JsonScalarSchema, value: unknown): string | undefined => {
  const isRightType =
    property.type === 'string'
      ? typeof value === 'string'
      : property.type === 'boolean'
        ? typeof value === 'boolean'
        : typeof value === 'number' && Number.isFinite(value) && (property.type === 'number' || Number.isInteger(value));

  if (!isRightType || (property.enum && !property.enum.includes(value as string))) {
    return `"${name}" must be ${describeType(property)}, not ${JSON.stringify(value)?.slice(0, 80)}`;
  }
  if (typeof value === 'string') {
    if (property.minLength !== undefined && value.length < property.minLength) {
      return `"${name}" must not be empty`;
    }
    if (property.maxLength !== undefined && value.length > property.maxLength) {
      return `"${name}" is longer than ${property.maxLength} characters`;
    }
  }
  if (typeof value === 'number') {
    if (property.minimum !== undefined && value < property.minimum) {
      return `"${name}" must be at least ${property.minimum}`;
    }
    if (property.maximum !== undefined && value > property.maximum) {
      return `"${name}" must be at most ${property.maximum}`;
    }
  }
  return undefined;
};

const checkObject = (schema: JsonInputSchema, values: Record<string, unknown>, prefix: string): string[] => {
  const problems = (schema.required ?? [])
    .filter((name) => values[name] === undefined || values[name] === null)
    .map((name) => `"${prefix}${name}" is required`);

  for (const [name, value] of Object.entries(values)) {
    const property = schema.properties[name];

    if (!property) {
      if (schema.additionalProperties === false) {
        problems.push(`"${prefix}${name}" is not an input of this tool; it takes ${Object.keys(schema.properties).join(', ') || 'none'}`);
      }
      continue;
    }
    if (value !== undefined && value !== null) {
      problems.push(...checkValue(`${prefix}${name}`, property, value));
    }
  }
  return problems;
};

const checkValue = (name: string, property: JsonPropertySchema, value: unknown): string[] => {
  if (property.type === 'object') {
    return isRecord(value) ? checkObject(property, value, `${name}.`) : [`"${name}" must be an object`];
  }
  if (property.type !== 'array') {
    const problem = checkScalar(name, property, value);

    return problem ? [problem] : [];
  }
  if (!Array.isArray(value)) {
    return [`"${name}" must be an array`];
  }
  if (property.minItems !== undefined && value.length < property.minItems) {
    return [`"${name}" must hold at least ${property.minItems} ${property.minItems === 1 ? 'item' : 'items'}`];
  }
  if (property.maxItems !== undefined && value.length > property.maxItems) {
    return [`"${name}" holds more than ${property.maxItems} items`];
  }
  return value.flatMap((item, at) => checkValue(`${name}[${at}]`, property.items, item));
};

export const validateJsonInput = (schema: JsonInputSchema, input: unknown): string[] =>
  isRecord(input) ? checkObject(schema, input, '') : ['The input must be a JSON object'];
