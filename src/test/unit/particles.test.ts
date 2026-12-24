import * as assert from 'assert';
import { applyValueEdits, findNumericFields, computeValueEdits, prunePendingValues } from '../../formats/particles/particleValueEdits';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { findStartedNames, readFxList, readParticleDef } from '../../formats/particles/particleIni';
import { isSmudgeSystem } from '../../formats/particles/particleDef';
import type { ParticleDef } from '../../formats/particles/particleDef';
import { getEffectStateAt } from '../../formats/particles/fxEffects';
import { computeAngleAwayFrom, FIRE_BUDGET, ParticleWorld } from '../../formats/particles/particleSimulation';
import type { FxListDef } from '../../formats/particles/particleIni';

const BLOCK = `
FXParticleSystem TestSparks ; a comment
  System
    Priority = ALWAYS_RENDER
    ParticleName = test_spark.tga
    Shader = ALPHA
    Lifetime = 10 10
    BurstCount = 2 2
    BurstDelay = 4 4
    Size = 3 5
    SlaveSystem = TestSlave
  End
  Color = DefaultColor
    Color1 = R:255 G:0 B:0 0
    Color2 = R:0 G:0 B:255 10
  End
  Alpha = DefaultAlpha
    Alpha1 = 0.00 0.00 0
    Alpha2 = 1.00 1.00 5
    Alpha3 = 0.00 0.00 10
  End
  Update = DefaultUpdate
    SizeRate = 1 1
    SizeRateDamping = 0.5 0.5
  End
  Physics = DefaultPhysics
    Gravity = -0.5
    VelocityDamping = 1 1
  End
  EmissionVelocity = OrthoEmissionVelocity
    Z = 2 2
  End
  EmissionVolume = CylinderEmissionVolume
    Radius = 4
    Length = 2
    IsHollow = Yes
  End
  Draw = DefaultDraw
  End
  Wind = DefaultWind
    WindMotion = PingPong
  End
End

FXParticleSystem TestSlave
  System
    Lifetime = 3 3
  End
End
`;

const FLAT = `
ParticleSystem TestFlat
  Lifetime = 20 30
  VolumeType = BOX
  VolBoxHalfSize = X:1 Y:2 Z:3
  VelocityType = OUTWARD
  VelOutward = 5 6
  VelOutwardOther = 1 1
End
`;

const FX = `
FXList FX_Test
  PlayEvenIfShrouded = Yes
  ParticleSystem
    Name = TestSparks
    Offset = X:0 Y:0 Z:10
    InitialDelay = 100
  End
  Sound
    Name = SomeSound
  End
  ParticleSystem
    Name = TestFlat
    Count = 2
  End
End
`;

const definitionsOf = (text: string) => findParticleDefinitions(text);

const worldOf = (...defs: ParticleDef[]) =>
  new ParticleWorld({
    findSystem: (name) =>
      defs.find((def) => def.name.toLowerCase() === name.toLowerCase()),
    findFxList: () => undefined,
  });

const worldFrom = (text: string) => {
  const definitions = definitionsOf(text);
  const systems = definitions.filter((definition) => definition.keyword !== 'FXList').map(readParticleDef);
  const lists = definitions.filter((definition) => definition.keyword === 'FXList').map(readFxList);
  const byName = <T extends { name: string }>(defs: T[], name: string) =>
    defs.find((def) => def.name.toLowerCase() === name.toLowerCase());

  return new ParticleWorld({
    findSystem: (name) => byName(systems, name),
    findFxList: (name) => byName(lists, name),
  });
};

const countBurstFrames = (world: ParticleWorld, id: number, frames: number) => {
  let bursts = 0;
  let born = 0;

  for (let frame = 0; frame < frames; frame++) {
    world.step();

    const system = world.find(id);
    const young = system?.particles.filter((particle) => particle.age === 1).length ?? 0;

    if (young > 0) {
      bursts++;
    }
    born += young;
  }
  return { bursts, born };
};

suite('Particle systems', () => {
  test('the block form reads its modules', () => {
    const [sparks, slave] = definitionsOf(BLOCK);
    const def = readParticleDef(sparks);

    assert.strictEqual(def.name, 'TestSparks');
    assert.strictEqual(def.shader, 'ALPHA');
    assert.strictEqual(def.particleName, 'test_spark.tga');
    assert.deepStrictEqual(def.size, { low: 3, high: 5 });
    assert.deepStrictEqual(def.volume, {
      type: 'cylinder',
      radius: 4,
      radiusRate: 0,
      length: 2,
      offset: [0, 0, 0],
      hollow: true,
    });
    assert.deepStrictEqual(def.velocity, {
      type: 'ortho',
      x: { low: 0, high: 0 },
      y: { low: 0, high: 0 },
      z: { low: 2, high: 2 },
    });
    assert.deepStrictEqual(def.colors[1], { rgb: [0, 0, 1], frame: 10 });
    assert.strictEqual(def.alphas[1].frame, 5);
    assert.strictEqual(def.drawModule, 'DefaultDraw');
    assert.strictEqual(def.wind?.motion, 'pingpong');
    assert.strictEqual(def.wind?.strength, 2);
    assert.strictEqual(def.slaveSystem, 'TestSlave');
    assert.strictEqual(readParticleDef(slave).shader, 'ADDITIVE');
  });

  test('a system textured SMUD is a heat haze unless it draws a model', () => {
    const sparks = readParticleDef(definitionsOf(BLOCK)[0]);

    assert.strictEqual(isSmudgeSystem(sparks), false);
    assert.strictEqual(isSmudgeSystem({ ...sparks, particleName: 'Smudge.tga' }), true);
    assert.strictEqual(isSmudgeSystem({ ...sparks, type: 'SMUDGE' }), true);
    assert.strictEqual(isSmudgeSystem({ ...sparks, particleName: 'SMUDGE.tga', type: 'DRAWABLE' }), false);
  });

  test('the flat form reads its emitter fields', () => {
    const def = readParticleDef(definitionsOf(FLAT)[0]);

    assert.strictEqual(def.form, 'flat');
    assert.deepStrictEqual(def.volume, {
      type: 'box',
      halfSize: [1, 2, 3],
      hollow: false,
    });
    assert.deepStrictEqual(def.velocity, {
      type: 'outward',
      speed: { low: 5, high: 6 },
      otherSpeed: { low: 1, high: 1 },
    });
  });

  test('an FX list keeps each particle and sound nugget and names the rest', () => {
    const list = readFxList(definitionsOf(FX)[0]);

    assert.deepStrictEqual(
      list.nuggets.map((nugget) => [
        nugget.system,
        nugget.count,
        nugget.offset,
        nugget.initialDelay.low,
      ]),
      [
        ['TestSparks', 1, [0, 0, 10], 100],
        ['TestFlat', 2, [0, 0, 0], 0],
      ],
    );
    assert.deepStrictEqual(list.sounds, [{ name: 'SomeSound', module: 1 }]);
    assert.deepStrictEqual(list.effects, []);
  });

  test('an FX list keeps its nuggets in file order across kinds', () => {
    const list = readFxList(
      definitionsOf(`
FXList FX_Order
  Sound
    Name = First
  End
  ParticleSystem
    Name = Second
    SystemLife = 60
  End
  ViewShake
    Type = NORMAL
    StopIfNuggetPlayed = Yes
  End
  ParticleSystem
    Name = Fourth
  End
End
`)[0],
    );

    assert.deepStrictEqual(
      list.entries.map((entry) => [entry.kind, entry.module, entry.stopsList]),
      [
        ['sound', 0, false],
        ['particleSystem', 1, false],
        ['effect', 2, true],
        ['particleSystem', 3, false],
      ],
    );
    assert.strictEqual(list.nuggets[0].systemLife, 60);
    assert.strictEqual(list.nuggets[1].systemLife, undefined);
  });

  test('a nugget with no Name stays in the list and still stops it', () => {
    const world = worldFrom(`
FXParticleSystem TestPuff
  System
    Lifetime = 5 5
    BurstCount = 1 1
  End
End

FXList FX_Nameless
  ParticleSystem
    StopIfNuggetPlayed = Yes
  End
  ParticleSystem
    Name = TestPuff
  End
End
`);

    assert.deepStrictEqual(world.fire('FX_Nameless', [0, 0, 0]), []);
  });

  test('an FX list run at a bone is a list it starts', () => {
    const list = readFxList(
      definitionsOf(`
FXList FX_Outer
  FXListAtBonePos
    FX = FX_Inner
    BoneName = STAFF
  End
End
`)[0],
    );

    assert.deepStrictEqual(findStartedNames(list).fxLists, ['FX_Inner']);
  });

  test('an FX list reads its other nuggets as effects, approximated or listed', () => {
    const list = readFxList(
      definitionsOf(`
FXList FX_Mixed
  LightPulse
    Color = R:255 G:128 B:0
    Radius = 80
    IncreaseTime = 100
    DecreaseTime = 400
    InitialDelay = 200
  End
  ViewShake
    Type = STRONG
  End
  CameraShakerVolume
    Radius = 100
    Duration_Seconds = 2
    Amplitude_Degrees = 3
  End
  TerrainScorch
    Type = RANDOM
    Radius = 25
  End
  FXListAtBonePos
    FX = FX_Inner
    BoneName = MUZZLE
  End
  BuffNugget
    BuffType = FIRE
  End
End
`)[0],
    );

    assert.deepStrictEqual(
      list.effects.map((effect) => [
        effect.slot,
        effect.approximation?.type,
        effect.delayFrames,
      ]),
      [
        ['LightPulse', 'flash', 0],
        ['ViewShake', 'shake', 0],
        ['CameraShakerVolume', 'shake', 0],
        ['TerrainScorch', 'scorch', 0],
        ['FXListAtBonePos', undefined, 0],
        ['BuffNugget', undefined, 0],
      ],
    );
    assert.deepStrictEqual(list.effects[0].approximation, {
      type: 'flash',
      color: [1, 128 / 255, 0],
      rise: 100,
      fall: 400,
      radius: 80,
    });
    assert.deepStrictEqual(list.effects[2].approximation, {
      type: 'shake',
      seconds: 2,
      degrees: 3,
    });
    assert.strictEqual(list.effects[4].detail, 'FX FX_Inner, BoneName MUZZLE');
  });

  test('approximated effects show from the frame their list fires until their end', () => {
    const effects = readFxList(
      definitionsOf(`
FXList FX_Timed
  LightPulse
    Color = R:0 G:0 B:255
    IncreaseTime = 100
    DecreaseTime = 100
    InitialDelay = 1000
  End
  ViewShake
    Type = NORMAL
  End
  TerrainScorch
    Radius = 30
  End
End
`)[0],
    ).effects;

    const peak = getEffectStateAt(effects, 3, 30);

    assert.deepStrictEqual(peak.flash?.color, [0, 0, 1]);
    assert.ok(peak.flash!.alpha > 0.4);
    assert.notStrictEqual(peak.shake, 0);
    assert.deepStrictEqual(peak.scorches, [30]);

    assert.deepStrictEqual(getEffectStateAt(effects, 90, 30), {
      shake: 0,
      scorches: [30],
    });
    assert.deepStrictEqual(getEffectStateAt(effects, 3, 30), peak);
  });

  test("a DynamicDecal waits its StartingDelay in the game's 30 Hz frames, truncated", () => {
    const [decal] = readFxList(
      definitionsOf(`
FXList FX_Decal
  DynamicDecal
    DecalName = test_decal.tga
    StartingDelay = 1010
  End
End
`)[0],
    ).effects;

    assert.strictEqual(decal.delayFrames, 30);
  });

  test('a light pulse that writes no times still fades out', () => {
    const [pulse] = readFxList(
      definitionsOf(`
FXList FX_Pulse
  LightPulse
    Color = R:255 G:255 B:255
  End
End
`)[0],
    ).effects;

    assert.deepStrictEqual(pulse.approximation, {
      type: 'flash',
      color: [1, 1, 1],
      rise: 0,
      fall: 300,
      radius: 100,
    });
    assert.ok(getEffectStateAt([pulse], 0, 30).flash);
    assert.strictEqual(getEffectStateAt([pulse], 15, 30).flash, undefined);
  });

  test('slider values are written back over the tokens they came from', () => {
    const [sparks] = definitionsOf(BLOCK);
    const fields = findNumericFields(sparks);
    const red = fields.find(
      (field) => field.keyword === 'Color1' && field.part === 'R',
    )!;
    const size = fields.find(
      (field) => field.keyword === 'Size' && field.part === 'max',
    )!;
    const edits = computeValueEdits(
      sparks,
      new Map([
        [red.id, 128.4],
        [size.id, 7.25],
      ]),
    );
    const text = applyValueEdits(BLOCK, edits);

    assert.match(text, /Color1 = R:128 G:0 B:0 0/);
    assert.match(text, /Size = 3 7\.25/);
    assert.strictEqual(readParticleDef(definitionsOf(text)[0]).size.high, 7.25);
  });

  test('a pending value is written to its own token after lines are added above and inside the block', () => {
    const size = findNumericFields(definitionsOf(BLOCK)[0]).find(
      (field) => field.keyword === 'Size' && field.part === 'max',
    )!;
    const shifted = ('; a note\n' + BLOCK).replace('    BurstDelay', '    InitialDelay = 3 3\n    BurstDelay');
    const text = applyValueEdits(
      shifted,
      computeValueEdits(definitionsOf(shifted)[0], new Map([[size.id, 7.25]])),
    );

    assert.strictEqual(text, shifted.replace('Size = 3 5', 'Size = 3 7.25'));
  });

  test('a pending value equal to the written one, or of a field that is gone, is forgotten', () => {
    const [sparks] = definitionsOf(BLOCK);
    const fields = findNumericFields(sparks);
    const gravity = fields.find((field) => field.keyword === 'Gravity')!;
    const radius = fields.find((field) => field.keyword === 'Radius')!;
    const values = new Map([
      [gravity.id, gravity.value],
      [radius.id, 9],
      ['system#0/nosuchfield#0:0', 1],
    ]);

    assert.strictEqual(prunePendingValues(sparks, values), 1);
    assert.deepStrictEqual([...values], [[radius.id, 9]]);
  });

  test('a value written with a percent sign keeps it', () => {
    const text = 'ParticleSystem Mist\n  Fade = 50% 2\nEnd';
    const [mist] = definitionsOf(text);
    const [fade] = findNumericFields(mist);

    assert.strictEqual(
      applyValueEdits(text, computeValueEdits(mist, new Map([[fade.id, 60]]))),
      'ParticleSystem Mist\n  Fade = 60% 2\nEnd',
    );
  });
});

suite('Particle simulation', () => {
  const [sparksText, slaveText] = definitionsOf(BLOCK);
  const sparks = readParticleDef(sparksText);
  const slave = readParticleDef(slaveText);

  test('an offset within FLT_EPSILON of the emitter counts as level with it', () => {
    const emitter = [0, 0, 0] as const;
    const near = 2 ** -24;

    assert.strictEqual(computeAngleAwayFrom([5, near, 0], [...emitter]), Math.PI * 2);
    assert.strictEqual(computeAngleAwayFrom([-5, -near, 0], [...emitter]), Math.PI);
    assert.ok(computeAngleAwayFrom([5, 2 ** -22, 0], [...emitter]) < Math.PI * 2);
  });

  test('a cylinder keeps a running radius, floored after its first emission', () => {
    const cylinder = (radius: number, radiusRate: number): ParticleDef => {
      const def = sparks;

      return {
        ...def,
        name: `Cylinder${radius}${radiusRate}`,
        volume: {
          type: 'cylinder',
          radius,
          radiusRate,
          length: 0,
          offset: [0, 0, 0],
          hollow: false,
        },
      };
    };
    const radiusAfter = (def: ParticleDef, steps: number) => {
      const world = worldOf(def);
      const id = world.spawn(def.name, [0, 0, 0])!;

      for (let step = 0; step < steps; step++) {
        world.step();
      }
      return world.find(id)!.cylinderRadius;
    };

    assert.strictEqual(radiusAfter(cylinder(0, 0), 0), 0);
    assert.strictEqual(radiusAfter(cylinder(0, 0), 1), 0.1);
    assert.strictEqual(radiusAfter(cylinder(4, 0.5), 2), 5);
    assert.strictEqual(radiusAfter(cylinder(1, -1), 3), 0.1);
  });

  test('key: a system turned with its object is born round it and leaves it turned', () => {
    const line = (turn: number) => {
      const world = worldFrom(`FXParticleSystem Line
  System
    Lifetime = 9 9
    BurstCount = 6 6
    BurstDelay = 1 1
  End
  EmissionVelocity = OrthoEmissionVelocity
    X = 0 0
    Y = -2 -2
    Z = 0 0
  End
  EmissionVolume = LineEmissionVolume
    StartPoint = X:-50 Y:0 Z:0
    EndPoint = X:50 Y:0 Z:0
  End
End
`);
      const id = world.spawn('Line', [0, 0, 0])!;

      world.setTurn(id, turn);
      world.step();
      return world.find(id)!.particles.map(({ position }) => position);
    };
    const turned = line(Math.PI / 2);

    assert.ok(line(0).some(([x]) => Math.abs(x) > 5) && line(0).every(([, y]) => y <= 0 && y > -5));
    assert.ok(turned.some(([, y]) => Math.abs(y) > 5), 'along the object, not the world');
    assert.ok(turned.every(([x]) => x >= -1e-6 && x < 5), 'off its own side');
  });

  test('bursts on its delay, keys alpha by snapping and dies on time', () => {
    const world = worldOf(sparks, slave);
    const id = world.spawn('TestSparks', [0, 0, 0])!;
    const system = () => world.find(id)!;

    world.step();
    assert.strictEqual(system().particles.length, 2);
    assert.strictEqual(world.find(system().slave)!.particles.length, 2);

    for (let frame = 1; frame < 5; frame++) {
      world.step();
    }
    assert.strictEqual(system().particles.length, 2);
    world.step();
    assert.strictEqual(system().particles.length, 4);

    const oldest = system().particles[0];

    assert.strictEqual(oldest.age, 6);
    assert.ok(Math.abs(oldest.alpha - 0.8) < 1e-9);
    assert.ok(Math.abs(oldest.color[0] - 0.4) < 1e-9);
    assert.ok(Math.abs(oldest.size - oldest.previousSize - 1 / 32) < 1e-9);

    for (let frame = 0; frame < 4; frame++) {
      world.step();
    }
    assert.ok(system().particles.every((particle) => particle.age < 10));
  });

  const ONE_SHOT = `
FXParticleSystem TestOneShot
  System
    IsOneShot = Yes
    Lifetime = 50 50
    SystemLifetime = 3
    BurstCount = 2 2
  End
End

FXParticleSystem TestHeldOneShot
  System
    IsOneShot = Yes
    Lifetime = 50 50
    SystemLifetime = 10
    BurstCount = 2 2
    BurstDelay = 4 4
  End
End

FXParticleSystem TestFractionalDelay
  System
    Lifetime = 50 50
    SystemLifetime = 6
    BurstCount = 1 1
    BurstDelay = 1.5 1.5
  End
End
`;

  test('a one-shot with no burst delay keeps bursting until its system lifetime ends', () => {
    const world = worldFrom(ONE_SHOT);
    const id = world.spawn('TestOneShot', [0, 0, 0])!;

    assert.deepStrictEqual(countBurstFrames(world, id, 10), { bursts: 3, born: 6 });
  });

  test('a one-shot with a burst delay bursts once, its countdown held', () => {
    const world = worldFrom(ONE_SHOT);
    const id = world.spawn('TestHeldOneShot', [0, 0, 0])!;

    assert.deepStrictEqual(countBurstFrames(world, id, 12), { bursts: 1, born: 2 });
  });

  test('a burst delay is truncated after the roll', () => {
    const world = worldFrom(ONE_SHOT);
    const id = world.spawn('TestFractionalDelay', [0, 0, 0])!;

    assert.strictEqual(countBurstFrames(world, id, 6).bursts, 3);
  });

  const LISTS = `
FXParticleSystem TestPuff
  System
    Lifetime = 50 50
    SystemLifetime = 30
    BurstCount = 1 1
  End
End

FXParticleSystem TestForever
  System
    Lifetime = 50 50
    BurstCount = 1 1
  End
End

FXList FX_Delayed
  ParticleSystem
    Name = TestPuff
    InitialDelay = 1000
  End
End

FXList FX_Lived
  ParticleSystem
    Name = TestPuff
    SystemLife = 60
  End
  ParticleSystem
    Name = TestForever
    SystemLife = 60
  End
End

FXList FX_Inner
  ParticleSystem
    Name = TestPuff
  End
End

FXList FX_AtBone
  FXListAtBonePos
    FX = FX_Inner
    BoneName = STAFF
  End
End

FXList FX_Stopping
  ParticleSystem
    Name = TestPuff
  End
  Sound
    Name = Played
    StopIfNuggetPlayed = Yes
  End
  ParticleSystem
    Name = TestForever
  End
End
`;

  test("a nugget's InitialDelay counts five frames a second, as the game converts it", () => {
    const world = worldFrom(LISTS);
    const [id] = world.fire('FX_Delayed', [0, 0, 0]);

    assert.strictEqual(world.find(id)!.delayLeft, 5);
  });

  test("a nugget's SystemLife replaces a finite system lifetime and leaves a forever one", () => {
    const world = worldFrom(LISTS);
    const [finite, forever] = world.fire('FX_Lived', [0, 0, 0]);

    assert.strictEqual(world.find(finite)!.systemLifetime, 60);
    assert.strictEqual(world.find(forever)!.systemLifetime, 0);
  });

  test('an FXListAtBonePos plays its nested list', () => {
    const world = worldFrom(LISTS);

    assert.deepStrictEqual(
      world.fire('FX_AtBone', [0, 0, 0]).map((id) => world.find(id)!.name),
      ['TestPuff'],
    );
  });

  test('a nugget that stops the list ends the walk once it has played', () => {
    const world = worldFrom(LISTS);

    assert.deepStrictEqual(
      world.fire('FX_Stopping', [0, 0, 0]).map((id) => world.find(id)!.name),
      ['TestPuff'],
    );
  });

  test("a terrain collision fires its list raised by the event's height offset", () => {
    const world = worldFrom(`
FXParticleSystem TestFaller
  System
    Lifetime = 50 50
    SystemLifetime = 1
    BurstCount = 1 1
  End
  Event = TerrainCollision
    EventFX = FX_Hit
    HeightOffset = 4 4
    KillAfterEvent = Yes
  End
End

FXParticleSystem TestHit
  System
    Lifetime = 5 5
    SystemLifetime = 1
    BurstCount = 1 1
  End
End

FXList FX_Hit
  ParticleSystem
    Name = TestHit
  End
End
`);

    world.spawn('TestFaller', [0, 0, 1]);
    world.step();

    const hit = world.systems.find((system) => system.name === 'TestHit');

    assert.strictEqual(hit?.origin[2], 5);
  });

  test('a muted nugget plays nothing and still stops the walk', () => {
    const definitions = definitionsOf(LISTS);
    const lists = definitions.filter((definition) => definition.keyword === 'FXList').map(readFxList);
    const stopping = lists.find((list) => list.name === 'FX_Stopping')!;
    const muted: FxListDef = {
      ...stopping,
      entries: stopping.entries.map((entry) => (entry.kind === 'sound' ? entry : { ...entry, isMuted: true })),
    };
    const world = new ParticleWorld({
      findSystem: (name) =>
        definitions.filter((definition) => definition.keyword !== 'FXList').map(readParticleDef).find((def) => def.name === name),
      findFxList: () => muted,
    });

    assert.deepStrictEqual(world.fire('FX_Stopping', [0, 0, 0]), []);
  });

  test('a list running itself at a bone ends within the fire budget', () => {
    const world = worldFrom(`
FXParticleSystem TestPuff
  System
    Lifetime = 5 5
    BurstCount = 1 1
  End
End

FXList FX_Loop
  ParticleSystem
    Name = TestPuff
    Count = 1000
  End
${'  FXListAtBonePos\n    FX = FX_Loop\n  End\n'.repeat(8)}End
`);
    const started = Date.now();
    const ids = world.fire('FX_Loop', [0, 0, 0]);

    assert.ok(ids.length <= FIRE_BUDGET.systems, `${ids.length} systems`);
    assert.ok(Date.now() - started < 1000);
  });

  test('systems a nested list starts begin their own chain of systems', () => {
    const world = worldFrom(`
FXParticleSystem TestPuff
  System
    Lifetime = 5 5
    BurstCount = 1 1
  End
End

FXList FX_Inner
  ParticleSystem
    Name = TestPuff
  End
End

FXList FX_Outer
  FXListAtBonePos
    FX = FX_Inner
  End
End
`);
    const [id] = world.fire('FX_Outer', [0, 0, 0]);

    assert.strictEqual(world.find(id)!.depth, 0);
  });
});
