// Shared settings schema helpers: supported field kinds, defaults, validation
// and the values handed to the host.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  extensionSettingsDefaults,
  extensionSettingsFields,
  extensionSettingsForHost,
  validateExtensionSettings,
} from '../dist/renderer/shared/extension-settings.js';

const require = createRequire(import.meta.url);
const mainSettings = require('../dist/src/shared/extension-settings.js');

const schema = {
  type: 'object',
  properties: {
    title: { type: 'string', title: 'Title', description: 'Shown in the log.', default: 'Hello', maxLength: 10 },
    level: { type: 'number', title: 'Level', default: 0.5, minimum: 0, maximum: 1 },
    count: { type: 'integer', minimum: 1, maximum: 5, default: 1 },
    verbose: { type: 'boolean', description: 'Extra lines.', default: false },
    mode: { type: 'string', enum: ['quiet', 'normal', 'loud'], default: 'normal' },
    tags: { type: 'array', title: 'Tags' },
  },
  required: ['title'],
  additionalProperties: false,
};

test('the settings fields describe supported types, titles, bounds and defaults', () => {
  const fields = extensionSettingsFields(schema);
  assert.deepEqual(
    fields.map((field) => [field.key, field.kind, field.required]),
    [
      ['title', 'string', true],
      ['level', 'number', false],
      ['count', 'integer', false],
      ['verbose', 'boolean', false],
      ['mode', 'enum', false],
      ['tags', 'unsupported', false],
    ],
  );
  const title = fields[0];
  assert.equal(title.title, 'Title');
  assert.equal(title.description, 'Shown in the log.');
  assert.equal(title.maxLength, 10);
  assert.equal(title.hasDefault, true);
  assert.equal(title.defaultValue, 'Hello');
  const count = fields[2];
  assert.equal(count.title, 'Count', 'a missing title falls back to a readable key');
  assert.equal(count.minimum, 1);
  assert.equal(count.maximum, 5);
  const mode = fields[4];
  assert.deepEqual(mode.enumValues, ['quiet', 'normal', 'loud']);
  assert.deepEqual(extensionSettingsDefaults(schema), {
    title: 'Hello',
    level: 0.5,
    count: 1,
    verbose: false,
    mode: 'normal',
  });
  assert.deepEqual(extensionSettingsFields({ type: 'object', properties: {} }), []);
  assert.deepEqual(extensionSettingsFields({ type: 'object' }), []);
});

test('enum labels and descriptions are optional, trimmed and aligned with enum values', () => {
  const metaSchema = {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        enum: ['quiet', 'normal', 'loud'],
        enumLabels: [' Quiet mode ', 'Normal mode', 'Loud mode', 'Extra label'],
        enumDescriptions: ['Example: {"level":1}', '', 'Example: {"level":9}'],
        default: 'normal',
      },
      plain: { type: 'string', enum: ['a', 'b'] },
      broken: {
        type: 'string',
        enum: ['x', 'y'],
        enumLabels: 'not-a-list',
        enumDescriptions: [7, 'Second description', 'ignored'],
      },
    },
  };
  const fields = extensionSettingsFields(metaSchema);
  assert.deepEqual(fields[0].enumLabels, ['Quiet mode', 'Normal mode', 'Loud mode']);
  assert.deepEqual(fields[0].enumDescriptions, ['Example: {"level":1}', '', 'Example: {"level":9}']);
  assert.deepEqual(fields[1].enumLabels, [], 'a plain enum keeps the raw values as labels');
  assert.deepEqual(fields[1].enumDescriptions, []);
  assert.deepEqual(fields[2].enumLabels, [], 'a non-list label value is ignored');
  assert.deepEqual(fields[2].enumDescriptions, ['', 'Second description'], 'non-text entries become empty help');
  assert.deepEqual(mainSettings.extensionSettingsFields(metaSchema), fields, 'main and page copies agree');
  assert.equal(validateExtensionSettings(metaSchema, { mode: 'loud' }).ok, true);
  assert.deepEqual(extensionSettingsDefaults(metaSchema), { mode: 'normal' });
  assert.equal(extensionSettingsForHost(metaSchema, { mode: 'quiet' }).mode, 'quiet');
});

test('settings validation accepts good values and rejects bad fields or extras', () => {
  const good = { title: 'Hi', level: 0.25, count: 3, verbose: true, mode: 'loud', tags: ['a'] };
  const checked = validateExtensionSettings(schema, good);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.value, good);

  const defaultsOnly = validateExtensionSettings(schema, { title: 'Only' });
  assert.equal(defaultsOnly.ok, true);
  assert.deepEqual(defaultsOnly.value, {
    title: 'Only',
    level: 0.5,
    count: 1,
    verbose: false,
    mode: 'normal',
  });

  const requiredNoDefault = {
    type: 'object',
    properties: { name: { type: 'string', title: 'Name' } },
    required: ['name'],
    additionalProperties: false,
  };
  const missing = validateExtensionSettings(requiredNoDefault, {});
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join('; '), /name is required/);
  const emptyRequired = validateExtensionSettings(schema, { title: '   ' });
  assert.equal(emptyRequired.ok, false);
  assert.match(emptyRequired.errors.join('; '), /title is required/);

  const bad = validateExtensionSettings(schema, {
    title: 'x'.repeat(11),
    level: 2,
    count: 1.5,
    verbose: 'yes',
    mode: 'other',
    extra: true,
  });
  assert.equal(bad.ok, false);
  const text = bad.errors.join('; ');
  assert.match(text, /title must be at most 10 characters/);
  assert.match(text, /level must be at most 1/);
  assert.match(text, /count must be a whole number/);
  assert.match(text, /verbose must be true or false/);
  assert.match(text, /mode must be one of the allowed values/);
  assert.match(text, /extra is not a setting of this extension/);

  for (const value of [NaN, Infinity, '0.5', null]) {
    assert.equal(validateExtensionSettings({ type: 'object', properties: { level: { type: 'number' } } }, { level: value }).ok, false);
  }
  assert.equal(validateExtensionSettings(schema, null).ok, false);
  assert.equal(validateExtensionSettings(schema, []).ok, false);
  assert.match(validateExtensionSettings(schema, 'nope').errors.join('; '), /settings must be a JSON object/);
  assert.equal(validateExtensionSettings(schema, { level: -1 }).ok, false);
  assert.equal(validateExtensionSettings(schema, { mode: 2 }).ok, false);
  assert.equal(validateExtensionSettings({ type: 'object', properties: {} }, {}).ok, true);
});

test('host settings merge defaults with valid saved values and ignore damaged data', () => {
  assert.deepEqual(
    extensionSettingsForHost(schema, { title: 'Saved', count: 4, mode: 'quiet', tags: ['kept'] }),
    {
      title: 'Saved',
      level: 0.5,
      count: 4,
      verbose: false,
      mode: 'quiet',
      tags: ['kept'],
    },
  );
  assert.deepEqual(
    extensionSettingsForHost(schema, { title: 7, level: 5, count: 'x', verbose: true, extra: true }),
    {
      title: 'Hello',
      level: 0.5,
      count: 1,
      verbose: true,
      mode: 'normal',
    },
    'invalid saved values fall back to defaults and unknown keys are dropped',
  );
  assert.deepEqual(extensionSettingsForHost(schema, null), extensionSettingsDefaults(schema));
  assert.deepEqual(extensionSettingsForHost({ type: 'object', properties: {} }, { anything: 1 }), {});
  assert.deepEqual(extensionSettingsForHost(schema, { title: 'Saved' }).title, 'Saved');
});

test('a schema key such as __proto__ stays an own setting and cannot change the prototype', () => {
  const protoSchema = JSON.parse(
    '{"type":"object","properties":{"__proto__":{"type":"string","default":"safe"},"constructor":{"type":"string"}},"additionalProperties":false}',
  );
  const defaults = extensionSettingsDefaults(protoSchema);
  assert.equal(Object.getPrototypeOf(defaults), Object.prototype);
  assert.equal(Object.hasOwn(defaults, '__proto__'), true);
  assert.equal(Object.getOwnPropertyDescriptor(defaults, '__proto__').value, 'safe');
  const hostValues = extensionSettingsForHost(protoSchema, JSON.parse('{"__proto__":"saved","constructor":"built"}'));
  assert.equal(Object.getOwnPropertyDescriptor(hostValues, '__proto__').value, 'saved');
  assert.equal(Object.getOwnPropertyDescriptor(hostValues, 'constructor').value, 'built');
  const checked = validateExtensionSettings(protoSchema, JSON.parse('{"__proto__":"ok","constructor":"yes"}'));
  assert.equal(checked.ok, true);
  assert.equal(Object.getOwnPropertyDescriptor(checked.value, '__proto__').value, 'ok');
  assert.equal(Object.getPrototypeOf(checked.value), Object.prototype);
  const bad = validateExtensionSettings(protoSchema, JSON.parse('{"__proto__":7}'));
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('; '), /__proto__ must be text/);
});

test('the main-process and page copies of the settings helpers agree', () => {
  const samples = [
    { title: 'Hi', mode: 'loud', count: 2, verbose: true, level: 0.1 },
    { title: '', level: 9, count: 1.2, mode: 'nope', extra: 1 },
    {},
  ];
  for (const sample of samples) {
    assert.deepEqual(mainSettings.extensionSettingsFields(schema), extensionSettingsFields(schema));
    assert.deepEqual(mainSettings.extensionSettingsDefaults(schema), extensionSettingsDefaults(schema));
    assert.deepEqual(
      mainSettings.validateExtensionSettings(schema, sample),
      validateExtensionSettings(schema, sample),
    );
    assert.deepEqual(
      mainSettings.extensionSettingsForHost(schema, sample),
      extensionSettingsForHost(schema, sample),
    );
  }
});
