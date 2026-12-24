export type SynthParameter = { type: number; text: string; int?: number; real?: number } | { coord: [number, number, number] };

export interface SynthCall {
  name: string;
  parameters: SynthParameter[];
  version?: number;
}

export interface SynthScript {
  script: string;
  conditions?: SynthCall[][];
  actions?: SynthCall[];
  actionsFalse?: SynthCall[];
}

export interface SynthGroup {
  group: string;
  children: (SynthScript | SynthGroup)[];
  version?: number;
}

export interface SynthScriptedMap {
  waypoints?: (string | [string, string])[];
  objects?: string[];
  areas?: string[];
  owned?: string[];
  sides?: string[];
  teams?: (string | SynthTeam)[];
  slots: (SynthScript | SynthGroup)[][];
}

export interface SynthTeam {
  name: string;
  owner: string;
  keys?: Record<string, string>;
}

export const text = (type: number, value: string): SynthParameter => ({ type, text: value });

const NEWEST: Record<string, number> = { Condition: 6, ScriptAction: 3, ScriptActionFalse: 3 };

interface Writer {
  out: number[];
  u8(...values: number[]): void;
  u16(value: number): void;
  u32(value: number): void;
  f32(value: number): void;
  str(value: string): void;
}

const createWriter = (): Writer => {
  const out: number[] = [];

  return {
    out,
    u8: (...values) => out.push(...values),
    u16: (value) => out.push(value & 255, (value >>> 8) & 255),
    u32: (value) => out.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255),
    f32: (value) => out.push(...new Uint8Array(new Float32Array([value]).buffer)),
    str: (value) => out.push(value.length & 255, value.length >>> 8, ...Array.from(value, (char) => char.charCodeAt(0))),
  };
};

export const buildScriptedMap = (spec: SynthScriptedMap): Uint8Array => {
  const names: string[] = [];
  const nameIndex = (name: string) => {
    if (!names.includes(name)) {
      names.push(name);
    }
    return names.indexOf(name) + 1;
  };
  const chunk = (writer: Writer, name: string, version: number, fill: (inner: Writer) => void) => {
    const inner = createWriter();

    fill(inner);
    writer.u32(nameIndex(name));
    writer.u16(version);
    writer.u32(inner.out.length);
    writer.out.push(...inner.out);
  };
  const call = (writer: Writer, kind: string, given: SynthCall) => {
    const version = given.version ?? NEWEST[kind];
    const trailer = kind === 'Condition' ? (version >= 5 ? 8 : 0) : version >= 3 ? 4 : 0;

    chunk(writer, kind, version, (inner) => {
      inner.u32(0);
      inner.u32((nameIndex(given.name) << 8) | 3);
      inner.u32(given.parameters.length);
      for (const parameter of given.parameters) {
        if ('coord' in parameter) {
          inner.u32(16);
          parameter.coord.forEach(inner.f32);
        } else {
          inner.u32(parameter.type);
          inner.u32(parameter.int ?? 0);
          inner.f32(parameter.real ?? 0);
          inner.str(parameter.text);
        }
      }
      for (let at = 0; at < trailer / 4; at++) {
        inner.u32(1);
      }
    });
  };
  const node = (writer: Writer, given: SynthScript | SynthGroup): void => {
    if ('group' in given) {
      chunk(writer, 'ScriptGroup', given.version ?? 3, (inner) => {
        inner.str(given.group);
        inner.u8(1, 0);
        given.children.forEach((child) => node(inner, child));
      });
      return;
    }
    chunk(writer, 'Script', 4, (inner) => {
      inner.str(given.script);
      inner.str('');
      inner.str('');
      inner.str('');
      inner.u8(1, 0, 1, 1, 1, 0);
      inner.u32(0);
      inner.u8(0, 0);
      inner.u32(0);
      inner.u8(0);
      inner.str('');
      inner.str('ALL');
      for (const and of given.conditions ?? []) {
        chunk(inner, 'OrCondition', 1, (or) => and.forEach((each) => call(or, 'Condition', each)));
      }
      (given.actions ?? []).forEach((each) => call(inner, 'ScriptAction', each));
      (given.actionsFalse ?? []).forEach((each) => call(inner, 'ScriptActionFalse', each));
    });
  };
  const body = createWriter();

  chunk(body, 'ObjectsList', 3, (list) => {
    const place = (template: string, entries: [string, number, string | number][]) =>
      chunk(list, 'Object', 3, (object) => {
        [100, 200, 0, 0].forEach(object.f32);
        object.u32(0);
        object.str(template);
        object.u16(entries.length);
        for (const [key, type, value] of entries) {
          object.u32((nameIndex(key) << 8) | type);
          if (typeof value === 'number') {
            object.u32(value);
          } else {
            object.str(value);
          }
        }
      });

    (spec.waypoints ?? []).forEach((given, at) => {
      const [name, label] = typeof given === 'string' ? [given, undefined] : given;

      place('*Waypoints/Waypoint', [
        ['waypointName', 3, name],
        ['waypointID', 1, at + 1],
        ...(label ? [['waypointPathLabel1', 3, label] as [string, number, string]] : []),
      ]);
    });
    (spec.objects ?? []).forEach((name) => place('GondorFighter', [['objectName', 3, name]]));
    (spec.owned ?? []).forEach((owner) => place('GondorFighter', [['originalOwner', 3, owner]]));
  });
  if (spec.sides) {
    chunk(body, 'SidesList', 1, (sides) => {
      sides.u32(spec.sides!.length);
      for (const name of spec.sides!) {
        sides.u16(1);
        sides.u32((nameIndex('playerName') << 8) | 3);
        sides.str(name);
        sides.u32(0);
      }
    });
  }

  const writeStrings = (writer: Writer, entries: [string, string][]) => {
    writer.u16(entries.length);
    for (const [key, value] of entries) {
      writer.u32((nameIndex(key) << 8) | 3);
      writer.str(value);
    }
  };

  chunk(body, 'Teams', 1, (teams) => {
    teams.u32((spec.teams ?? []).length);
    for (const team of spec.teams ?? []) {
      writeStrings(
        teams,
        typeof team === 'string' ? [['teamName', team]] : [['teamName', team.name], ['teamOwner', team.owner], ...Object.entries(team.keys ?? {})],
      );
    }
  });
  chunk(body, 'TriggerAreas', 1, (areas) => {
    areas.u32((spec.areas ?? []).length);
    (spec.areas ?? []).forEach((name, id) => {
      areas.str(name);
      areas.str('');
      areas.u32(id);
      areas.u32(3);
      [0, 0, 100, 0, 50, 80].forEach(areas.f32);
      areas.u32(0);
    });
  });
  chunk(body, 'PlayerScriptsList', 1, (lists) =>
    spec.slots.forEach((slot) => chunk(lists, 'ScriptList', 1, (list) => slot.forEach((each) => node(list, each)))),
  );
  chunk(body, 'MysteryChunk', 9, (mystery) => mystery.u8(1, 2, 3, 4));

  const out = createWriter();

  out.out.push(...Array.from('CkMp', (char) => char.charCodeAt(0)));
  out.u32(names.length);
  names.forEach((name, at) => {
    out.u8(name.length, ...Array.from(name, (char) => char.charCodeAt(0)));
    out.u32(at + 1);
  });
  out.out.push(...body.out);
  return Uint8Array.from(out.out);
};
