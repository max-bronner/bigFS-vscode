import { EASINGS, compileExpression } from '../../core/expression';
import type { DetectedTween } from './aptTweenDetection';
import type { Pose } from './aptPose';
import type { TimelineOperation } from './aptTimelineEdits';
import { l10n } from '../../core/l10n';

const PROPERTIES: (keyof Pose)[] = [
  'x',
  'y',
  'scaleX',
  'scaleY',
  'rotation',
  'skew',
  'alpha',
];

export class MotionScriptError extends Error {
  public constructor(
    public readonly line: number,
    message: string,
  ) {
    super(l10n.t('Line {0}: {1}', line + 1, message));
  }
}

const parseProperty = (name: string, line: number): keyof Pose => {
  const found = PROPERTIES.find(
    (each) => each.toLowerCase() === name.toLowerCase(),
  );

  if (!found) {
    throw new MotionScriptError(
      line,
      l10n.t('{0} is not a property: {1}', name, PROPERTIES.join(', ')),
    );
  }
  return found;
};

const parseNumber = (text: string, line: number): number => {
  const value = Number(text);

  if (!Number.isFinite(value)) {
    throw new MotionScriptError(line, l10n.t('{0} is not a number', text));
  }
  return value;
};

export const parseMotionScript = (source: string): TimelineOperation[] => {
  const operations: TimelineOperation[] = [];

  source.split(/\r?\n/).forEach((raw, line) => {
    const text = raw.replace(/(\/\/|#).*$/, '').trim();

    if (!text) {
      return;
    }

    const head =
      /^(?:depth\s+(-?\d+)\s*,\s*)?frames?\s+(\d+)(?:\s*-\s*(\d+))?\s*:\s*(.+)$/i.exec(
        text,
      );

    if (!head) {
      throw new MotionScriptError(
        line,
        l10n.t('write [depth N,] frames A-B: what happens'),
      );
    }

    const depth = head[1] === undefined ? undefined : Number(head[1]);
    const from = Number(head[2]);
    const to = head[3] === undefined ? from : Number(head[3]);

    if (to < from) {
      throw new MotionScriptError(line, l10n.t('frames {0}-{1} run backwards', from, to));
    }

    const needDepth = (what: string) => {
      if (depth === undefined) {
        throw new MotionScriptError(line, l10n.t('{0} needs a depth', what));
      }
      return depth;
    };

    for (const action of head[4]
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)) {
      const words = action.split(/\s+/);
      const verb = words[0].toLowerCase();
      const tween = /^(\w+)\s+(-?[\d.]+)\s*->\s*(-?[\d.]+)(?:\s+(\w+))?$/.exec(
        action,
      );
      const formula = /^(\w+)\s*=\s*(.+)$/.exec(action);

      if (tween) {
        const key = parseProperty(tween[1], line);
        const start = parseNumber(tween[2], line);
        const end = parseNumber(tween[3], line);
        const easing = tween[4] ?? 'linear';

        if (!EASINGS[easing]) {
          throw new MotionScriptError(
            line,
            l10n.t('{0} is not an easing: {1}', easing, Object.keys(EASINGS).join(', ')),
          );
        }
        operations.push({
          op: 'animate',
          depth: needDepth(l10n.t('a tween')),
          from,
          to,
          formulas: { [key]: `${start} + (${end} - ${start}) * t` },
          easing,
        });
      } else if (formula) {
        const key = parseProperty(formula[1], line);

        try {
          compileExpression(formula[2]);
        } catch (error) {
          throw new MotionScriptError(line, (error as Error).message);
        }
        operations.push({
          op: 'animate',
          depth: needDepth(l10n.t('a formula')),
          from,
          to,
          formulas: { [key]: formula[2] },
        });
      } else if (verb === 'fade' || verb === 'hide') {
        operations.push({
          op: 'hide',
          depth: needDepth(verb),
          from,
          to,
          how: verb === 'fade' ? 'alpha' : 'remove',
        });
      } else if (verb === 'show') {
        operations.push({
          op: 'show',
          depth: needDepth('show'),
          from,
          to,
          like: from > 0 ? from - 1 : to + 1,
        });
      } else if (verb === 'insert' && words.length === 2) {
        operations.push({
          op: 'insert',
          at: to + 1,
          count: parseNumber(words[1], line),
        });
      } else if (verb === 'retime' && words.length === 2) {
        operations.push({
          op: 'retime',
          from,
          to,
          length: parseNumber(words[1], line),
        });
      } else if (
        (verb === 'delete' || verb === 'duplicate' || verb === 'reverse') &&
        words.length === 1
      ) {
        operations.push({ op: verb, from, to });
      } else {
        throw new MotionScriptError(
          line,
          l10n.t('"{0}" is not something a script does', action),
        );
      }
    }
  });
  return operations;
};

const round = (value: number) => Math.round(value * 1000) / 1000;

export const tweensAsScript = (tweens: DetectedTween[]): string =>
  tweens
    .map(
      (tween) =>
        `depth ${tween.depth}, frames ${tween.from}-${tween.to}: ` +
        tween.changes
          .map(
            (key) =>
              `${key} ${round(tween.start[key])} -> ${round(tween.end[key])}` +
              (tween.easing === 'linear' ? '' : ` ${tween.easing}`),
          )
          .join('; '),
    )
    .join('\n');
