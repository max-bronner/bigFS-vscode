import type {
  Behaviour,
  TimelineCommand,
} from '../../formats/apt/aptBehaviour';
import type { StageHost } from './avm/value';
import { isTimeline } from './instance';
import type { Instance } from './instance';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

const MAX_CHAIN = 16;

export type BehaviourRunner = (
  self: Instance,
  behaviour: Behaviour | undefined,
  why: string,
) => void;

const describeCommand = (command: TimelineCommand): string => {
  const on = command.target.length ? l10n.t(' on {0}', command.target.join('.')) : '';

  if (command.op !== 'goto') {
    return command.op + on;
  }

  const where =
    command.label !== undefined
      ? `"${command.label}"`
      : l10n.t('frame {0}', command.frame);

  return `${command.play ? 'gotoAndPlay' : 'gotoAndStop'} ${where}${on}`;
};

export const createBehaviourRunner = (
  stage: Pick<StageHost, 'root' | 'goTo' | 'labelFrame'>,
  log: (line: string) => void,
): BehaviourRunner => {
  let chain = 0;

  const apply = (target: Instance, command: TimelineCommand): void => {
    switch (command.op) {
      case 'goto': {
        const frame =
          command.label !== undefined
            ? stage.labelFrame(target, command.label)
            : command.frame;

        if (frame !== undefined) {
          stage.goTo(target, frame, command.play);
        }
        break;
      }
      case 'play':
        target.playing = true;
        break;
      case 'stop':
        target.playing = false;
        break;
      case 'next':
      case 'prev':
        stage.goTo(
          target,
          target.frame + (command.op === 'next' ? 1 : -1),
          false,
        );
        break;
    }
  };

  const findTarget = (self: Instance, path: string[]): Instance | undefined => {
    let at: Instance | undefined = self;

    for (const part of path) {
      const lower = part.toLowerCase();

      if (lower === '_parent') {
        at = at?.parent;
        while (at && !isTimeline(at)) {
          at = at.parent;
        }
      } else if (lower === '_root') {
        at = stage.root;
      } else if (lower !== 'this') {
        at =
          at &&
          [...at.children.values()].find(
            (child) => child.name?.toLowerCase() === lower,
          );
      }
    }
    return at && isTimeline(at) ? at : undefined;
  };

  return (self, behaviour, why) => {
    if (!behaviour || chain >= MAX_CHAIN) {
      return;
    }

    chain++;
    try {
      const done: string[] = [];

      for (const command of behaviour.commands) {
        const target = findTarget(self, command.target);

        if (target) {
          apply(target, command);
          done.push(describeCommand(command));
        } else {
          done.push(
            l10n.t('{0} (no {1})', describeCommand(command), command.target.join('.')),
          );
        }
      }
      if (why !== 'frame') {
        log(
          `${why}: ${done.join(', ') || l10n.t('nothing to run')}` +
            (behaviour.skipped
              ? l10n.t(' · {0} not run{1}', formatCount(behaviour.skipped, l10n.t('statement'), l10n.t('statements')), behaviour.conditional ? l10n.t(' (conditional)') : '')
              : ''),
        );
      }
    } finally {
      chain--;
    }
  };
};
