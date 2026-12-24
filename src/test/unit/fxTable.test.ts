import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { findFlatFieldPlace } from '../../game/fx/findFlatFieldPlace';
import { FX_NUGGET_KINDS, findNuggetKind, NUGGET_ADMISSION_FIELDS } from '../../game/fx/fxNuggetKinds';
import { findModuleKind, findModuleSlot, PARTICLE_MODULE_SLOTS } from '../../game/fx/particleModuleSlots';
import type { FxField } from '../../game/fx/fxField';

const fieldOf = (fields: readonly FxField[] | undefined, name: string) =>
  fields?.find((field) => field.name === name);

suite('FX table', () => {
  test('every nugget kind an FX list may hold is described', () => {
    assert.deepStrictEqual(
      FX_NUGGET_KINDS.map((kind) => kind.keyword).sort(),
      [
        'AttachedModel', 'BuffNugget', 'CameraShakerVolume', 'DynamicDecal', 'EvaEvent', 'FXListAtBonePos',
        'FXParticleSysBoneNugget', 'Laser', 'LightPulse', 'ParticleSystem', 'RayEffect', 'Sound',
        'TerrainScorch', 'TintDrawable', 'Tracer', 'ViewShake',
      ],
    );
    assert.deepStrictEqual(
      NUGGET_ADMISSION_FIELDS.map((field) => field.name),
      [
        'SourceObjectFilter', 'ObjectFilter', 'RequiredSourceModelConditions', 'ExcludedSourceModelConditions',
        'RequiredSecondaryModelConditions', 'ExcludedSecondaryModelConditions', 'StopIfNuggetPlayed', 'Weather',
      ],
    );
  });

  test('every module slot of a block-form system is described, with the kinds it takes', () => {
    assert.deepStrictEqual(
      PARTICLE_MODULE_SLOTS.map((slot) => slot.slot),
      ['System', 'Color', 'Alpha', 'Update', 'Physics', 'EmissionVelocity', 'EmissionVolume', 'Draw', 'Wind', 'Event', 'Emitter'],
    );
    assert.ok(findModuleKind('emissionvolume', 'CYLINDEREMISSIONVOLUME'));
    assert.ok(findModuleKind('System', undefined));
    assert.strictEqual(findModuleKind('Draw', 'NoSuchDraw'), undefined);
  });

  test('every field the INI schema knows of a particle system module is described', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../assets/sageIniSchema.json'), 'utf8')) as {
      contexts: { n: string; f: [string, number][] }[];
    };
    const missing: string[] = [];

    for (const context of schema.contexts) {
      const [root, slot, kind] = context.n.split(/ > | /);

      if (root !== 'FXParticleSystem' || !slot) {
        continue;
      }
      const fields = kind ? findModuleKind(slot, kind)?.fields : findModuleSlot(slot)?.kinds.flatMap((each) => each.fields);

      for (const [name] of context.f) {
        if (!fieldOf(fields, name)) {
          missing.push(`${context.n}: ${name}`);
        }
      }
    }
    assert.deepStrictEqual(missing, []);
  });

  test('a draw module takes the fields the engine reads of it', () => {
    const renderObject = findModuleKind('Draw', 'RenderObjectDraw')?.fields;

    assert.strictEqual(fieldOf(renderObject, 'MultiRenderObjects')?.kind, 'flag');
    assert.strictEqual(fieldOf(renderObject, 'NumObjects3')?.kind, 'integer');
    assert.strictEqual(fieldOf(renderObject, 'Percent2')?.kind, 'number');
    assert.ok(fieldOf(renderObject, 'Shader3')?.values?.includes('W3D_EMISSIVE'));
    assert.strictEqual(fieldOf(renderObject, 'SinkOnTerrainCollision')?.defaultValue, 'No');
    assert.strictEqual(fieldOf(findModuleKind('Draw', 'LightningDraw')?.fields, 'TileTexture')?.kind, 'flag');
    assert.strictEqual(fieldOf(findModuleKind('Draw', 'LightningDraw')?.fields, 'MultiChance')?.kind, 'number');
    assert.strictEqual(fieldOf(findModuleKind('Draw', 'GpuDraw')?.fields, 'ModelName')?.references, 'model');
  });

  test('a field says what it refers to, its unit and its default', () => {
    const system = findModuleKind('System', undefined)?.fields;
    const nugget = findNuggetKind('particlesystem')?.fields;

    assert.strictEqual(fieldOf(system, 'SlaveSystem')?.references, 'particleSystem');
    assert.strictEqual(fieldOf(system, 'ParticleName')?.references, 'texture');
    assert.strictEqual(fieldOf(findModuleKind('Event', 'TerrainCollision')?.fields, 'EventFX')?.references, 'fxList');
    assert.strictEqual(fieldOf(findNuggetKind('Sound')?.fields, 'Name')?.references, 'audioEvent');
    assert.strictEqual(fieldOf(nugget, 'InitialDelay')?.unit, 'milliseconds');
    assert.strictEqual(fieldOf(system, 'InitialDelay')?.unit, 'frames');
    assert.strictEqual(fieldOf(system, 'Shader')?.defaultValue, 'ADDITIVE');
    assert.strictEqual(fieldOf(findModuleKind('Update', 'DefaultUpdate')?.fields, 'SizeRateDamping')?.defaultValue, '1 1');
    assert.strictEqual(fieldOf(findModuleKind('Wind', 'DefaultWind')?.fields, 'WindAngleChangeMin')?.highField, 'WindAngleChangeMax');
  });

  test('a flat-form field finds its place in the block form', () => {
    assert.deepStrictEqual(findFlatFieldPlace('VelOrthoZ'), {
      slot: 'EmissionVelocity',
      kind: 'OrthoEmissionVelocity',
      field: 'Z',
    });
    assert.deepStrictEqual(findFlatFieldPlace('VolCylinderRadius'), {
      slot: 'EmissionVolume',
      kind: 'CylinderEmissionVolume',
      field: 'Radius',
    });
    assert.deepStrictEqual(findFlatFieldPlace('IsHollow', 'box'), {
      slot: 'EmissionVolume',
      kind: 'BoxEmissionVolume',
      field: 'IsHollow',
    });
    assert.deepStrictEqual(findFlatFieldPlace('Gravity'), { slot: 'Physics', kind: 'DefaultPhysics', field: 'Gravity' });
    assert.deepStrictEqual(findFlatFieldPlace('lifetime'), { slot: 'System', field: 'Lifetime' });
    assert.strictEqual(findFlatFieldPlace('VolumeType'), undefined);
    assert.strictEqual(findFlatFieldPlace('AngleX'), undefined);
  });
});
