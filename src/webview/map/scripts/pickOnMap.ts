import { element } from '../../shared/element';
import { isInsidePolygon } from '../../../formats/map/mapGround';
import { toBareName } from '../../../game/mapScripts/scriptUses';
import { getObjectName, getOwner, isWaypoint, roundTo } from '../mapModel';
import type { MapView } from '../protocol';
import { l10n } from '../../../core/l10n';

export type PickKind = 'unit' | 'waypoint' | 'area' | 'team' | 'position';

export type PickResult =
  | { kind: 'name'; name: string }
  | { kind: 'unnamed'; object: number; template: string }
  | { kind: 'point'; x: number; y: number }
  | { kind: 'area'; points: [number, number][] };

const AREA_HALF_SIZE = 100;

export const isInsideCorners = (x: number, y: number, corners: readonly (readonly [number, number])[]): boolean =>
  corners.length > 2 &&
  isInsidePolygon(
    corners.map(([cx]) => cx),
    corners.map(([, cy]) => cy),
    x,
    y,
  );

export const toAreaCorners = (corners: readonly [number, number][]): [number, number][] => {
  if (corners.length >= 3) {
    return [...corners];
  }

  const [x, y] = corners[0];

  return [
    [roundTo(x - AREA_HALF_SIZE), roundTo(y - AREA_HALF_SIZE)],
    [roundTo(x + AREA_HALF_SIZE), roundTo(y - AREA_HALF_SIZE)],
    [roundTo(x + AREA_HALF_SIZE), roundTo(y + AREA_HALF_SIZE)],
    [roundTo(x - AREA_HALF_SIZE), roundTo(y + AREA_HALF_SIZE)],
  ];
};

const getPrompt = (kind: PickKind): string =>
  ({
    unit: l10n.t('Click the unit or building'),
    waypoint: l10n.t('Click a waypoint, or the ground to make one'),
    area: l10n.t('Click in an area, or click corners of a new one and press Enter (one corner: a square)'),
    team: l10n.t('Click a unit of the team'),
    position: l10n.t('Click the place'),
  })[kind];

export interface MapPicker {
  isPicking(): boolean;
  start(kind: PickKind, done: (result: PickResult) => void): void;
  cancel(): void;
  pick(x: number, y: number, reach: number): void;
  getCorners(): readonly [number, number][];
  keydown(event: KeyboardEvent): boolean;
}

export interface MapPickerHost {
  getMap(): MapView;
  redraw(): void;
  announce(text: string): void;
}

export const createMapPicker = (host: MapPickerHost): MapPicker => {
  const banner = element('div', undefined, 'script-banner');
  const text = element('span');
  const done = element('button', l10n.t('Done'), 'script-button');
  const cancelButton = element('button', l10n.t('Cancel (Esc)'), 'script-button');
  let picking: { kind: PickKind; done: (result: PickResult) => void } | undefined;
  let corners: [number, number][] = [];

  const stop = () => {
    picking = undefined;
    corners = [];
    banner.remove();
    host.redraw();
  };
  const finish = (result: PickResult) => {
    const current = picking;

    stop();
    current?.done(result);
  };
  const confirm = () => {
    if (picking?.kind === 'area' && corners.length) {
      finish({ kind: 'area', points: toAreaCorners(corners) });
    }
  };
  const say = (message: string) => {
    text.textContent = message;
    host.announce(message);
  };

  banner.setAttribute('role', 'status');
  done.type = cancelButton.type = 'button';
  done.onclick = confirm;
  cancelButton.onclick = stop;
  banner.append(text, done, cancelButton);

  return {
    isPicking: () => !!picking,
    start(kind, onPick) {
      stop();
      picking = { kind, done: onPick };
      done.hidden = true;
      document.body.append(banner);
      say(getPrompt(kind));
    },
    cancel: stop,
    getCorners: () => corners,
    pick(x, y, reach) {
      if (!picking) {
        return;
      }

      const map = host.getMap();
      const near = map.objects
        .map((object, index) => ({ object, index, distance: Math.hypot(object.x - x, object.y - y) }))
        .filter(({ distance }) => distance <= reach)
        .sort((first, second) => first.distance - second.distance);
      const at = [roundTo(x), roundTo(y)] as [number, number];

      if (picking.kind === 'position') {
        finish({ kind: 'point', x: at[0], y: at[1] });
      } else if (picking.kind === 'waypoint') {
        const waypoint = near.find(({ object }) => isWaypoint(object) && getObjectName(object));

        finish(waypoint ? { kind: 'name', name: getObjectName(waypoint.object) } : { kind: 'point', x: at[0], y: at[1] });
      } else if (picking.kind === 'unit') {
        const unit = near.find(({ object }) => !isWaypoint(object));

        if (unit) {
          const name = getObjectName(unit.object);

          finish(name ? { kind: 'name', name } : { kind: 'unnamed', object: unit.index, template: unit.object.template });
        } else {
          say(l10n.t('Nothing stands there. Click a unit or building.'));
        }
      } else if (picking.kind === 'team') {
        const member = near.find(({ object }) => toBareName(getOwner(object)));

        if (member) {
          finish({ kind: 'name', name: toBareName(getOwner(member.object)) });
        } else {
          say(l10n.t('No team stands there. Click a unit that belongs to a team.'));
        }
      } else {
        const area = corners.length ? undefined : map.triggerAreas.find((candidate) => isInsideCorners(x, y, candidate.points as [number, number][]));

        if (area) {
          finish({ kind: 'name', name: area.name });
          return;
        }
        corners.push(at);
        done.hidden = false;
        say(l10n.t('{0} corners. Press Enter or Done; one corner makes a square.', corners.length));
        host.redraw();
      }
    },
    keydown(event) {
      if (!picking || (event.key !== 'Escape' && event.key !== 'Enter')) {
        return false;
      }
      if (event.key === 'Escape') {
        stop();
      } else {
        confirm();
      }
      return true;
    },
  };
};
