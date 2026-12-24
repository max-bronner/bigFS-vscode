import type { MapScriptCall, MapScriptNode, MapScriptParameter } from '../../formats/map/mapFile';
import type { ScriptEdit } from '../../formats/map/mapScriptEdit';
import { l10n } from '../../core/l10n';
import { createCall, type CallEntry, type CallPart, type ScriptVersions } from './callCatalogue';
import { createGroup, createScript, type GroupOfKind, type ScriptOfKind } from './editScripts';
import { formatParameter, getParameterSpec } from './scriptParameters';
import { walkScripts, listScriptLines } from './scriptNodes';
import { findNearName } from './listScriptChoices';
import { formatHeader, listCallTypes, printScriptText, readCallSwitches, toCallKey, type CallTypes } from './printScriptText';
import { formatValue, readLiteralValue } from './scriptTextValues';
import type { ScriptSyntax, TextCall, TextNode, TextProblem, TextScript, TextSpan } from './scriptTextSyntax';

export interface ScriptBuildContext {
  catalogue: readonly CallEntry[];
  originals: readonly MapScriptNode[];
  lists: readonly (readonly MapScriptNode[])[];
  versions: ScriptVersions;
}

export interface ScriptBuild {
  nodes: MapScriptNode[];
  problems: TextProblem[];
  sources: Map<MapScriptNode, TextNode>;
}

const joinComment = (lines: readonly string[]): string => lines.join('\r\n');

const normalise = (text: string): string => text.split(/\r\n|\r|\n/).map((line) => line.trimEnd()).join('\n').trimEnd();

const keepComment = (stored: string | undefined, lines: readonly string[]): string => {
  const written = joinComment(lines);

  return stored !== undefined && normalise(stored) === normalise(written) ? stored : written;
};

const isSameText = (a: MapScriptNode, b: MapScriptNode, types: CallTypes): boolean =>
  a.kind === 'group' || b.kind === 'group' ? formatHeader(a) === formatHeader(b) : normalise(printScriptText([a], types)) === normalise(printScriptText([b], types));

export const buildScriptNodes = (syntax: ScriptSyntax, context: ScriptBuildContext): ScriptBuild => {
  const { catalogue, originals, lists, versions } = context;
  const types = listCallTypes(catalogue);
  const entries = new Map(catalogue.map((entry) => [toCallKey(entry.part, entry.name), entry]));
  const problems = [...syntax.problems];
  const sources = new Map<MapScriptNode, TextNode>();
  const stored = new Map<string, MapScriptCall>();

  walkScripts(lists, ({ node }) => {
    for (const { line, call } of listScriptLines(node)) {
      stored.set(toCallKey(line.part === 'condition' ? 'condition' : 'action', call.name), call);
    }
  });

  const report = (span: TextSpan, message: string, severity: TextProblem['severity'] = 'error') => {
    problems.push({ line: span.line, start: span.start, endLine: span.endLine, end: span.end, severity, message });
  };

  const pool = new Map<string, MapScriptNode[]>();
  const taken = new Set<MapScriptNode>();

  walkScripts([originals], ({ node }) => {
    const key = `${node.kind}:${node.name}`;

    pool.set(key, [...(pool.get(key) ?? []), node]);
  });

  const buildValues = (call: TextCall, part: CallPart, original: MapScriptCall | undefined): MapScriptParameter[] | undefined => {
    const key = toCallKey(part, call.name);
    const expected =
      types.get(key) ?? (original ?? stored.get(key))?.record?.values.map((value) => value.type);
    const isAllRecords = call.args.every((arg) => arg.kind === 'record');

    if (!isAllRecords && !expected) {
      report(call.nameSpan, l10n.t('No shipped map shows what {0} takes: write each value with its type, as { type: 0, int: 1 }', call.name));
      return undefined;
    }
    if (expected && !isAllRecords && call.args.length !== expected.length) {
      report(call.nameSpan, l10n.t('{0} takes {1} values, not {2}', call.name, expected.length, call.args.length));
      return undefined;
    }

    const values = call.args.map((arg, at) => {
      const value = readLiteralValue(arg, expected?.[at] ?? -1);

      if (!value) {
        const type = expected?.[at] ?? -1;

        report(arg, l10n.t('This is not a value for "{0}"', getParameterSpec(type).noun()));
        return undefined;
      }

      const old = original?.record?.values[at];

      return old && formatValue(old, expected?.[at]) === formatValue(value, expected?.[at]) ? old : value;
    });

    return values.every((value): value is MapScriptParameter => !!value) ? values : undefined;
  };

  const buildCall = (call: TextCall, part: CallPart, original: MapScriptCall | undefined): MapScriptCall | undefined => {
    const key = toCallKey(part, call.name);
    const entry = entries.get(key);

    if (!entry && !stored.has(key)) {
      const other = entries.get(toCallKey(part === 'condition' ? 'action' : 'condition', call.name));
      const near = findNearName(call.name, catalogue.filter((item) => item.part === part).map((item) => item.name));

      report(
        call.nameSpan,
        other
          ? part === 'condition'
            ? l10n.t('{0} is an action, which goes after "then" or "else"', call.name)
            : l10n.t('{0} is a condition, which goes after "when", "and" or "or"', call.name)
          : near
            ? l10n.t('There is no {0}. Did you mean {1}?', call.name, near)
            : l10n.t('There is no condition or action called {0}', call.name),
      );
      return undefined;
    }
    if (call.negated && part !== 'condition') {
      report(call.nameSpan, l10n.t('Only a condition can be turned round with "not"'));
    }

    const values = buildValues(call, part, original);

    if (!values) {
      return undefined;
    }

    const model = original ?? stored.get(key);
    const base =
      original ??
      createCall({ name: call.name, part, ordinal: entry?.ordinal || model?.record?.ordinal || 0, types: [] }, versions);
    const record = base.record!;
    const switches = readCallSwitches(base);
    const trailer = [...record.trailer];

    if (call.off !== switches.off) {
      if (trailer.length < 4) {
        report(call.nameSpan, l10n.t('This line is stored in an old form that cannot be turned off'));
        return undefined;
      }
      trailer.splice(0, 4, call.off ? 0 : 1, 0, 0, 0);
    }
    if (part === 'condition' && call.negated !== switches.negated) {
      if (trailer.length < 8) {
        report(call.nameSpan, l10n.t('This line is stored in an old form that cannot be turned round'));
        return undefined;
      }
      trailer.splice(4, 4, call.negated ? 1 : 0, 0, 0, 0);
    }

    const isKept =
      original && values.length === record.values.length && values.every((value, at) => value === record.values[at]) && trailer.every((byte, at) => byte === record.trailer[at]);

    return isKept ? original : { ...base, parameters: values.map(formatParameter), enabled: !call.off, record: { ...record, values, trailer } };
  };

  const createMatcher = (originalCalls: readonly MapScriptCall[], part: CallPart, written: readonly TextCall[]) => {
    const free = [...originalCalls];
    const exact = new Map<TextCall, MapScriptCall>();
    const take = (call: TextCall, test: (original: MapScriptCall) => boolean) => {
      const at = free.findIndex((original) => original.name === call.name && test(original));

      if (at >= 0 && !exact.has(call)) {
        exact.set(call, free.splice(at, 1)[0]);
      }
    };

    for (const call of written) {
      take(call, (original) => {
        const values = original.record?.values ?? [];
        const expected = types.get(toCallKey(part, call.name));
        const { off, negated } = readCallSwitches(original);

        return (
          off === call.off &&
          (part !== 'condition' || negated === call.negated) &&
          values.length === call.args.length &&
          values.every((value, at) => {
            const type = expected?.length === values.length ? expected[at] : value.type;
            const read = readLiteralValue(call.args[at], type);

            return !!read && formatValue(read, type) === formatValue(value, type);
          })
        );
      });
    }
    for (const call of written) {
      take(call, () => true);
    }
    return (call: TextCall) => buildCall(call, part, exact.get(call));
  };

  const buildScript = (script: TextScript, original: ScriptOfKind | undefined): ScriptOfKind => {
    const base = original ?? createScript(script.name.value, versions);
    const condition = createMatcher(original?.conditions.flat() ?? [], 'condition', script.conditions.flat());
    const action = createMatcher(original ? [...original.actions, ...original.actionsFalse] : [], 'action', [...script.actions, ...script.actionsFalse]);
    const build = (calls: readonly TextCall[], make: (call: TextCall) => MapScriptCall | undefined) => calls.flatMap((call) => make(call) ?? []);
    const difficulties = ['easy', 'normal', 'hard'].filter((level) => (script.difficulties ?? ['easy', 'normal', 'hard']).includes(level));
    const hasSequence = script.sequential || script.loop || script.loopCount !== 0 || !!script.target || script.phases !== undefined;

    if (hasSequence && !base.sequence) {
      report(script.name, l10n.t('This script is stored in an old form that holds no sequence settings'));
    }

    const sequence = base.sequence && {
      ...base.sequence,
      runSequentially: script.sequential,
      loop: script.loop,
      loopCount: script.loopCount,
      targetIsUnit: script.target ? script.target.isUnit : true,
      target: script.target?.name ?? '',
      ...(base.sequence.phases !== undefined ? { phases: script.phases ?? 'ALL' } : {}),
    };
    const conditions = script.conditions.map((and) => build(and, condition));
    const oldVersions = base.record?.orVersions ?? [];

    return {
      ...base,
      name: script.name.value,
      comment: keepComment(original?.comment, script.comment),
      conditionComment: keepComment(original?.conditionComment, script.conditionComment),
      actionComment: keepComment(original?.actionComment, script.actionComment),
      active: !script.off,
      oneShot: script.once,
      difficulties,
      subroutine: script.subroutine,
      delaySeconds: script.delaySeconds,
      ...(sequence ? { sequence } : {}),
      conditions,
      actions: build(script.actions, action),
      actionsFalse: build(script.actionsFalse, action),
      record: { ...base.record!, orVersions: conditions.map((_, at) => oldVersions[at] ?? oldVersions[0] ?? versions.or) },
    };
  };

  const buildLevel = (written: readonly TextNode[], level: readonly MapScriptNode[]): MapScriptNode[] => {
    const matches = new Map<TextNode, MapScriptNode>();
    const match = (node: TextNode, original: MapScriptNode | undefined) => {
      if (original && !matches.has(node) && !taken.has(original)) {
        matches.set(node, original);
        taken.add(original);
      }
    };

    for (const node of written) {
      match(node, level.find((original) => original.kind === node.kind && original.name === node.name.value && !taken.has(original)));
    }
    for (const node of written) {
      match(node, pool.get(`${node.kind}:${node.name.value}`)?.find((original) => !taken.has(original)));
    }

    const names = new Set(written.map((node) => `${node.kind}:${node.name.value}`));

    written.forEach((node, at) => {
      const there = level[at];

      if (there?.kind === node.kind && !names.has(`${there.kind}:${there.name}`)) {
        match(node, there);
      }
    });
    return written.map((node) => {
      const original = matches.get(node);
      let built: MapScriptNode;

      if (node.kind === 'group') {
        const old = original as GroupOfKind | undefined;
        const base = old ?? createGroup(node.name.value, versions);
        const children = buildLevel(node.children, old?.children ?? []);
        const group: GroupOfKind = { ...base, name: node.name.value, active: !node.off, subroutine: node.subroutine, children };
        const isKept = old && isSameText(old, group, types) && children.length === old.children.length && children.every((child, at) => child === old.children[at]);

        built = isKept ? old : group;
      } else {
        const old = original as ScriptOfKind | undefined;
        const script = buildScript(node, old);

        built = old && isSameText(old, script, types) ? old : script;
      }
      sources.set(built, node);
      return built;
    });
  };

  const nodes = buildLevel(syntax.nodes, originals);

  return { nodes, problems, sources };
};

const findRisingRun = (values: readonly (number | undefined)[]): Set<number> => {
  const tails: number[] = [];
  const before: (number | undefined)[] = [];

  values.forEach((value, at) => {
    if (value === undefined) {
      return;
    }

    let low = 0;
    let high = tails.length;

    while (low < high) {
      const middle = (low + high) >> 1;

      if (values[tails[middle]]! < value) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    before[at] = low ? tails[low - 1] : undefined;
    tails[low] = at;
  });

  const run = new Set<number>();

  for (let at = tails[tails.length - 1]; at !== undefined; at = before[at] as number) {
    run.add(at);
  }
  return run;
};

export const toScriptTextEdits = (parent: readonly number[], originals: readonly MapScriptNode[], built: readonly MapScriptNode[]): ScriptEdit[] => {
  const places = new Map(originals.map((node, at) => [node, at]));
  const claimed = new Set<number>();
  const from: (number | undefined)[] = built.map((node) => {
    const at = places.get(node);

    if (at !== undefined) {
      claimed.add(at);
    }
    return at;
  });
  const claim = (node: MapScriptNode, at: number, test: (original: MapScriptNode, place: number) => boolean) => {
    if (from[at] !== undefined) {
      return;
    }

    const place = originals.findIndex((original, index) => !claimed.has(index) && original.kind === node.kind && test(original, index));

    if (place >= 0) {
      from[at] = place;
      claimed.add(place);
    }
  };

  built.forEach((node, at) => claim(node, at, (original) => original.name === node.name));
  built.forEach((node, at) => claim(node, at, (_, place) => place === at));

  const stationary = findRisingRun(from);
  const edits: ScriptEdit[] = [];
  const kept = new Set<number>();

  built.forEach((node, at) => {
    const place = from[at];

    if (stationary.has(at)) {
      const original = originals[place!];

      kept.add(place!);
      if (node === original) {
        return;
      }
      if (node.kind === 'group' && original.kind === 'group') {
        if (formatHeader(node) !== formatHeader(original)) {
          edits.push({ kind: 'scriptSet', path: [...parent, place!], node: { ...node, children: [] } });
        }
        edits.push(...toScriptTextEdits([...parent, place!], original.children, node.children));
      } else {
        edits.push({ kind: 'scriptSet', path: [...parent, place!], node });
      }
      return;
    }

    let anchor = originals.length;

    for (let next = at + 1; next < built.length; next++) {
      if (stationary.has(next)) {
        anchor = from[next]!;
        break;
      }
    }
    if (place !== undefined && node === originals[place]) {
      kept.add(place);
      edits.push({ kind: 'scriptMove', paths: [[...parent, place]], parent: [...parent], index: anchor });
    } else {
      edits.push({ kind: 'scriptInsert', parent: [...parent], index: anchor, nodes: [node] });
    }
  });
  originals.forEach((_, place) => {
    if (!kept.has(place)) {
      edits.push({ kind: 'scriptDelete', path: [...parent, place] });
    }
  });
  return edits;
};
