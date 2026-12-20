import type { ValidationResult } from './extensions.js';

/**
 * Small JSON Schema helper shared by the main process and the Extensions page.
 * It covers the simple settings form: string, number, integer, boolean and
 * enum fields, with title, description, default, required, min/max, minLength
 * and maxLength. Enum fields may also add optional enumLabels and
 * enumDescriptions arrays next to enum: friendly option labels and short help
 * text for the selected option. Other field types stay untouched and are shown
 * as unsupported.
 */

export type ExtensionSettingKind = 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'unsupported';

export type ExtensionSettingField = {
  key: string;
  kind: ExtensionSettingKind;
  title: string;
  description: string;
  required: boolean;
  enumValues: unknown[];
  /** Display labels aligned with enumValues; an empty entry falls back to the value. */
  enumLabels: string[];
  /** Help text aligned with enumValues, shown under the select for the selected option. */
  enumDescriptions: string[];
  hasDefault: boolean;
  defaultValue?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  step?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** Define an own field so a schema key such as __proto__ cannot change the prototype. */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

function cloneJson(value: unknown): unknown {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right) return false;
  if (typeof left === 'object' && left !== null && right !== null) {
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch {
      return false;
    }
  }
  return false;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function enumValuesOf(property: Record<string, unknown>): unknown[] {
  if (!Array.isArray(property.enum)) return [];
  return property.enum.filter((value) => value !== undefined);
}

function enumTextListOf(value: unknown, count: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, count).map((entry) => (typeof entry === 'string' ? entry.trim() : ''));
}

function declaredType(property: Record<string, unknown>): string | null {
  const raw = property.type;
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    const names = raw.filter((value): value is string => typeof value === 'string');
    for (const name of names) {
      if (name === 'string' || name === 'number' || name === 'integer' || name === 'boolean') return name;
    }
    return names[0] ?? null;
  }
  return null;
}

function kindOf(property: Record<string, unknown>): ExtensionSettingKind {
  if (enumValuesOf(property).length > 0) return 'enum';
  const type = declaredType(property);
  if (type === 'string' || type === 'number' || type === 'integer' || type === 'boolean') return type;
  return 'unsupported';
}

function humanizeKey(key: string): string {
  const words = key
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (!words) return key;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function textOf(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function valueProblem(field: ExtensionSettingField, value: unknown): string | null {
  switch (field.kind) {
    case 'enum':
      return field.enumValues.some((entry) => sameJsonValue(entry, value)) ? null : 'must be one of the allowed values';
    case 'string':
      if (typeof value !== 'string') return 'must be text';
      if (field.minLength !== undefined && value.length < field.minLength) {
        return `must be at least ${field.minLength} characters`;
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return `must be at most ${field.maxLength} characters`;
      }
      return null;
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return field.kind === 'integer' ? 'must be a whole number' : 'must be a number';
      }
      if (field.kind === 'integer' && !Number.isInteger(value)) return 'must be a whole number';
      if (field.minimum !== undefined && value < field.minimum) return `must be at least ${field.minimum}`;
      if (field.maximum !== undefined && value > field.maximum) return `must be at most ${field.maximum}`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    default:
      return null;
  }
}

/** Read the supported fields from a manifest `settings` schema, in declared order. */
export function extensionSettingsFields(schema: unknown): ExtensionSettingField[] {
  if (!isRecord(schema) || !isRecord(schema.properties)) return [];
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((name): name is string => typeof name === 'string')
      : [],
  );
  const fields: ExtensionSettingField[] = [];
  for (const [key, raw] of Object.entries(schema.properties)) {
    if (!isRecord(raw)) continue;
    const kind = kindOf(raw);
    const enumValues = kind === 'enum' ? enumValuesOf(raw).map((entry) => cloneJson(entry)) : [];
    const enumLabels = kind === 'enum' ? enumTextListOf(raw.enumLabels, enumValues.length) : [];
    const enumDescriptions =
      kind === 'enum' ? enumTextListOf(raw.enumDescriptions, enumValues.length) : [];
    const field: ExtensionSettingField = {
      key,
      kind,
      title: textOf(raw.title, humanizeKey(key)),
      description: textOf(raw.description, ''),
      required: required.has(key),
      enumValues,
      enumLabels,
      enumDescriptions,
      hasDefault: false,
    };
    const minimum = finiteNumber(raw.minimum);
    if (minimum !== undefined) field.minimum = minimum;
    const maximum = finiteNumber(raw.maximum);
    if (maximum !== undefined) field.maximum = maximum;
    const minLength = finiteNumber(raw.minLength);
    if (minLength !== undefined) field.minLength = minLength;
    const maxLength = finiteNumber(raw.maxLength);
    if (maxLength !== undefined) field.maxLength = maxLength;
    const step = finiteNumber(raw.step);
    if (step !== undefined) field.step = step;
    if (hasOwn(raw, 'default') && raw.default !== undefined) {
      if (kind === 'unsupported' || valueProblem(field, raw.default) === null) {
        field.hasDefault = true;
        field.defaultValue = cloneJson(raw.default);
      }
    }
    fields.push(field);
  }
  return fields;
}

/** The valid defaults from the schema, with no user values applied. */
export function extensionSettingsDefaults(schema: unknown): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of extensionSettingsFields(schema)) {
    if (field.hasDefault) setOwn(values, field.key, cloneJson(field.defaultValue));
  }
  return values;
}

/**
 * Settings for the host context: schema defaults overlaid with valid saved
 * values. Invalid or unknown saved keys are ignored so a damaged file can
 * never stop an extension from loading.
 */
export function extensionSettingsForHost(schema: unknown, saved: unknown): Record<string, unknown> {
  const values = extensionSettingsDefaults(schema);
  const raw = isRecord(saved) ? saved : {};
  for (const field of extensionSettingsFields(schema)) {
    if (!hasOwn(raw, field.key) || raw[field.key] === undefined) continue;
    const value = raw[field.key];
    if (field.kind === 'unsupported') {
      try {
        setOwn(values, field.key, cloneJson(value));
      } catch {
        /* skip values that are not JSON */
      }
      continue;
    }
    if (valueProblem(field, value) === null) setOwn(values, field.key, cloneJson(value));
  }
  return values;
}

/** Validate and normalize the values from the settings form before saving. */
export function validateExtensionSettings(schema: unknown, raw: unknown): ValidationResult<Record<string, unknown>> {
  if (!isRecord(raw)) return { ok: false, errors: ['settings must be a JSON object'] };
  const fields = extensionSettingsFields(schema);
  const known = new Set(fields.map((field) => field.key));
  const errors: string[] = [];
  if (isRecord(schema) && schema.additionalProperties === false) {
    for (const key of Object.keys(raw)) {
      if (!known.has(key) && raw[key] !== undefined) errors.push(`${key} is not a setting of this extension`);
    }
  }
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    const present = hasOwn(raw, field.key) && raw[field.key] !== undefined;
    if (!present) {
      if (field.hasDefault) {
        setOwn(values, field.key, cloneJson(field.defaultValue));
      } else if (field.required) {
        errors.push(`${field.key} is required`);
      }
      continue;
    }
    const value = raw[field.key];
    if (field.kind === 'unsupported') {
      try {
        setOwn(values, field.key, cloneJson(value));
      } catch {
        errors.push(`${field.key} must be a JSON value`);
      }
      continue;
    }
    const problem = valueProblem(field, value);
    if (problem) {
      errors.push(`${field.key} ${problem}`);
      continue;
    }
    if (field.required && field.kind === 'string' && (value as string).trim() === '') {
      errors.push(`${field.key} is required`);
      continue;
    }
    setOwn(values, field.key, cloneJson(value));
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: values };
}
