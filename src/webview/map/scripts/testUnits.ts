import { element } from '../../shared/element';
import { isDefaultTeam, readEntry, UNIT_SPEED, type TestUnit, type TestWorld } from '../../../game/scriptTest/testWorld';
import type { PlaygroundInstance } from '../playgroundStore';
import { paintLabel, type GroundProjection } from '../editPaint';
import type { TestSession } from './testSession';
import { l10n } from '../../../core/l10n';

export interface TestUnits {
  readonly element: HTMLElement;
  update(): void;
  paint(context: CanvasRenderingContext2D, project: GroundProjection): void;
  pick(x: number, y: number, reach: number): boolean;
  listModels(groundHeight: (x: number, y: number) => number): PlaygroundInstance[];
  listPlaced(): number[];
  send(x: number, y: number): boolean;
  keydown(event: KeyboardEvent): boolean;
}

const PLAYER_COLOURS = ['#bbbbbb', '#4fc3ff', '#ff6f6f', '#7ee07e', '#ffd24a', '#c89bff', '#ff9a4a', '#4ae0d0', '#ff8fd0'];
const MAX_LABELS = 30;
const DOT = 3.5;
const MAX_MODELS = 200;
const MODEL_ID_BASE = 2_000_000;

const toPickKey = (world: TestWorld, unit: TestUnit): string => {
  const team = world.teams.get(unit.team);

  return unit.name || !team || isDefaultTeam(team) ? `unit:${unit.id}` : `team:${unit.team}`;
};

const listPicked = (world: TestWorld, picked: string): TestUnit[] => {
  const [kind, value] = picked.split(/:(.*)/s);

  return world.units.filter((unit) => unit.isAlive && (kind === 'unit' ? unit.id === Number(value) : unit.team === value));
};

export const createTestUnits = (session: TestSession, changed: () => void, getMap: () => { sides: readonly Parameters<typeof readEntry>[0][]; objects: readonly { x: number; y: number }[] }): TestUnits => {
  const root = element('div', undefined, 'test-units');
  const list = element('select');
  const title = element('span');
  const kill = element('button', l10n.t('Kill (K)'), 'script-button');
  const places = element('select');
  const health = element('input');
  const attackedBy = element('select');
  const seenBy = element('select');
  const hint = element('span', l10n.t('Right-click the ground to move them'), 'script-where');
  let picked = '';

  list.setAttribute('aria-label', l10n.t('Unit or team'));
  places.setAttribute('aria-label', l10n.t('Move to'));
  kill.type = 'button';
  health.type = 'number';
  health.min = '0';
  health.max = '100';
  health.className = 'test-health';
  health.setAttribute('aria-label', l10n.t('Health in percent'));
  health.title = l10n.t('Health in percent');
  attackedBy.setAttribute('aria-label', l10n.t('Attacked by'));
  seenBy.setAttribute('aria-label', l10n.t('Seen by'));
  root.append(list, title, kill, places, health, attackedBy, seenBy, hint);

  const getPicked = (): TestUnit[] => {
    const run = session.getRun();

    return run && picked ? listPicked(run.world, picked) : [];
  };

  const choose = (next: string) => {
    picked = next;
    changed();
  };

  const mark = (select: HTMLSelectElement, how: 'attacked' | 'seen') => () => {
    if (select.value) {
      session.markUnits(getPicked().map((unit) => unit.id), how, select.value.slice('player:'.length));
      select.value = '';
    }
  };

  attackedBy.onchange = mark(attackedBy, 'attacked');
  seenBy.onchange = mark(seenBy, 'seen');
  health.onchange = () => session.setHealth(getPicked().map((unit) => unit.id), Number(health.value) || 0);
  list.onchange = () => choose(list.value);
  kill.onclick = () => session.killUnits(getPicked().map((unit) => unit.id));
  places.onchange = () => {
    const run = session.getRun();
    const [kind, name] = places.value.split(/:(.*)/s);
    const corners = kind === 'area' ? run?.world.areas.get(name) : undefined;
    const at = corners
      ? [corners.reduce((sum, point) => sum + point[0], 0) / corners.length, corners.reduce((sum, point) => sum + point[1], 0) / corners.length]
      : run?.world.waypoints.get(name);

    places.value = '';
    if (at) {
      const [x, y] = Array.isArray(at) ? at : [at.x, at.y];

      session.moveUnits(getPicked().map((unit) => unit.id), x, y);
    }
  };

  const fill = (select: HTMLSelectElement, options: [string, string][], taken: string) => {
    const key = JSON.stringify(options);

    if (select.dataset.options !== key) {
      select.dataset.options = key;
      select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
    }
    select.value = taken;
  };

  const isChanged = (unit: TestUnit, objects: readonly { x: number; y: number }[]): boolean => {
    const placed = unit.object === undefined ? undefined : objects[unit.object];

    return !placed || !unit.isAlive || placed.x !== unit.x || placed.y !== unit.y;
  };

  return {
    element: root,
    update() {
      const world = session.getRun()?.world;

      if (!world) {
        picked = '';
        return;
      }

      const listed = new Map<string, string>();

      for (const unit of world.units) {
        const team = world.teams.get(unit.team);

        if (unit.isAlive && unit.name) {
          listed.set(toPickKey(world, unit), l10n.t('Unit {0}', unit.name));
        }
        if (unit.isAlive && team && !isDefaultTeam(team)) {
          listed.set(`team:${unit.team}`, l10n.t('Team {0}', team.name));
        }
      }

      const members = getPicked();

      if (picked && !members.length) {
        picked = '';
      }
      if (picked && !listed.has(picked)) {
        listed.set(picked, picked.startsWith('unit:') ? l10n.t('Unit {0}', members[0].name || members[0].template) : l10n.t('Team {0}', world.teams.get(members[0].team)?.name ?? ''));
      }
      fill(list, [['', l10n.t('Pick a unit or team…')], ...[...listed].sort((first, second) => first[1].localeCompare(second[1]))], picked);
      fill(
        places,
        [
          ['', l10n.t('Move to…')],
          ...[...world.waypoints.keys()].map((name): [string, string] => [`waypoint:${name}`, l10n.t('Waypoint {0}', name)]),
          ...[...world.areas.keys()].map((name): [string, string] => [`area:${name}`, l10n.t('Area {0}', name)]),
        ],
        '',
      );
      const players = world.players.map((player): [string, string] => [`player:${player}`, player || l10n.t('Neutral')]);

      fill(attackedBy, [['', l10n.t('Attacked by…')], ...players], '');
      fill(seenBy, [['', l10n.t('Seen by…')], ...players], '');
      if (document.activeElement !== health) {
        health.value = members.length ? String(Math.round(members.reduce((sum, unit) => sum + unit.health, 0) / members.length)) : '';
      }
      health.disabled = attackedBy.disabled = seenBy.disabled = !members.length;
      title.textContent = !members.length ? '' : members.length === 1 ? l10n.t('1 unit') : l10n.t('{0} units', members.length);
      kill.disabled = places.disabled = !members.length;
      hint.hidden = !members.length;
    },
    paint(context, project) {
      const world = session.getRun()?.world;

      if (!world) {
        return;
      }

      const chosen = new Set(getPicked());
      const labels = new Map<string, { at: [number, number][]; colour: string; isPicked: boolean }>();

      context.save();
      for (const unit of world.units) {
        const at = unit.isAlive ? project(unit.x, unit.y) : undefined;

        if (!at) {
          continue;
        }

        const colour = PLAYER_COLOURS[Math.max(0, world.players.indexOf(unit.owner)) % PLAYER_COLOURS.length];
        const team = world.teams.get(unit.team);
        const label = unit.name || (team && !isDefaultTeam(team) ? team.name : '');

        context.beginPath();
        context.arc(at[0], at[1], chosen.has(unit) ? DOT + 2 : DOT, 0, Math.PI * 2);
        context.fillStyle = colour;
        context.fill();
        context.strokeStyle = chosen.has(unit) ? '#ffffff' : 'rgba(0, 0, 0, 0.75)';
        context.lineWidth = chosen.has(unit) ? 2.5 : 1;
        context.stroke();
        if (label) {
          const known = labels.get(label) ?? { at: [], colour, isPicked: false };

          known.at.push([at[0], at[1]]);
          known.isPicked ||= chosen.has(unit);
          labels.set(label, known);
        }
      }

      const isCrowded = labels.size > MAX_LABELS;

      for (const [label, { at, colour, isPicked }] of labels) {
        if (!isCrowded || isPicked) {
          const x = at.reduce((sum, point) => sum + point[0], 0) / at.length;
          const y = at.reduce((sum, point) => sum + point[1], 0) / at.length;

          paintLabel(context, label, [x, y - DOT - 4], colour);
        }
      }
      context.restore();
    },
    listModels(groundHeight) {
      const world = session.getRun()?.world;

      if (!world) {
        return [];
      }

      const { sides, objects } = getMap();
      const colours = new Map(
        sides.map((side) => {
          const argb = Number(readEntry(side, 'playerColor')) || 0;

          return [readEntry(side, 'playerName'), [((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255] as [number, number, number]];
        }),
      );

      return world.units
        .filter((unit) => unit.isAlive && isChanged(unit, objects))
        .slice(0, MAX_MODELS)
        .map((unit): PlaygroundInstance => ({
          id: MODEL_ID_BASE + unit.id,
          template: unit.template,
          position: [unit.x, unit.y, groundHeight(unit.x, unit.y)],
          angle: unit.angle,
          houseColour: colours.get(unit.owner) ?? null,
          conditions: [],
          ...(unit.route.length ? { action: { isMoving: true, turning: 0, isAttacking: false, speed: UNIT_SPEED } } : {}),
        }));
    },
    listPlaced() {
      const { objects } = getMap();
      let models = 0;

      return (session.getRun()?.world.units ?? []).flatMap((unit) => {
        if (unit.object === undefined || !isChanged(unit, objects)) {
          return [];
        }
        return !unit.isAlive || ++models <= MAX_MODELS ? [unit.object] : [];
      });
    },
    pick(x, y, reach) {
      const unit = session
        .getRun()
        ?.world.units.filter((candidate) => candidate.isAlive && Math.hypot(candidate.x - x, candidate.y - y) <= reach)
        .sort((first, second) => Math.hypot(first.x - x, first.y - y) - Math.hypot(second.x - x, second.y - y))[0];

      if (!unit) {
        return false;
      }
      choose(toPickKey(session.getRun()!.world, unit));
      return true;
    },
    send(x, y) {
      const ids = getPicked().map((unit) => unit.id);

      if (ids.length) {
        session.moveUnits(ids, x, y);
      }
      return ids.length > 0;
    },
    keydown(event) {
      if (!getPicked().length || event.ctrlKey || event.metaKey || event.altKey) {
        return false;
      }
      if (event.key === 'k' || event.key === 'K') {
        session.killUnits(getPicked().map((unit) => unit.id));
        return true;
      }
      if (event.key === 'Escape') {
        choose('');
        return true;
      }
      return false;
    },
  };
};
