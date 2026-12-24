import type { Vec3 } from '../../formats/w3d/w3dPose';
import { pickAbilityPhases } from '../../game/objects/abilityPlan';
import { findBodyDraw } from '../../game/objects/drawStates';
import { groupStates } from '../../game/objects/groupStates';
import { readStateConditions } from '../../game/objects/objectScene';
import { createSearchPicker } from '../shared/createSearchPicker';
import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import type { DictEntryView, PlaygroundRequest } from './protocol';
import type { PlaygroundPass } from './playgroundPass';
import { findNearestObject, isPlaceable, selectInBox, spreadAround, toScreenBox } from './playgroundGeometry';
import type { ProjectedObject } from './playgroundGeometry';
import { getUnitCombat, giveOrder } from './playgroundOrders';
import { createPalette } from './playgroundPalette';
import type { PaletteEntry } from './playgroundPalette';
import {
  MAX_INSTANCES,
  TARGET_DUMMY,
  findComposition,
  findTemplate,
  loadEffects,
  onPlaygroundChanged,
  playground,
} from './playgroundStore';
import type { PlaygroundInstance } from './playgroundStore';
import type { TerrainScene } from './terrainScene';
import type { KeptInstance } from './playgroundKeep';
import { vscode } from './messaging';
import type { ToolHandler } from './toolRouter';
import { l10n } from '../../core/l10n';
import { createColourPicker } from '../shared/createColourPicker';

export interface PlaygroundView {
  open3d(): TerrainScene | undefined;
  getScene(): TerrainScene | undefined;
  getPass(): PlaygroundPass | undefined;
  getSides(): readonly (readonly DictEntryView[])[];
  onSelectionChanged?(): void;
}

type PlaygroundMode = { kind: 'place'; entry: PaletteEntry } | { kind: 'fire' } | undefined;

const TURN_STEP = Math.PI / 12;
const TURN_ORDER_STEP = Math.PI / 2;
const CLICK_SLOP = 5;
const PICK_RADIUS = 28;
const DEFAULT_CUSTOM_COLOUR = { red: 0x3a / 255, green: 0x5b / 255, blue: 0xd0 / 255, alpha: 1 };

const readEntry = (dict: readonly DictEntryView[], key: string) =>
  dict.find((entry) => entry.key.toLowerCase() === key.toLowerCase())?.value.value;

const toColour = (argb: number): Vec3 => [((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255];

export const createPlaygroundPanel = (container: HTMLElement, view: PlaygroundView) => {
  const section = element('div', undefined, 'playground');
  const palette = createPalette({ onArm: (entry) => arm(entry), onDrag: (entry, event) => drag(entry, event) });
  const fxPicker = createSearchPicker({ placeholder: l10n.t('FX list to fire'), label: l10n.t('Playground FX list') });
  const owner = element('select');
  const custom = createColourPicker({ value: DEFAULT_CUSTOM_COLOUR, label: l10n.t('The house colour of a custom player') });
  const fireButton = element('button', l10n.t({ message: 'Fire', comment: 'fire an effect' }));
  const hint = element('div', '', 'muted playground-hint');
  const list = element('div', undefined, 'playground-list');
  const details = element('div', undefined, 'playground-details');
  const clearButton = element('button', l10n.t('Clear playground'));
  const selectionBox = element('div', undefined, 'playground-selection-box');
  let mode: PlaygroundMode;
  let shownKey = '';
  let isOwnerPicked = false;
  let ghostAngle = 0;

  section.id = 'playground';
  owner.setAttribute('aria-label', l10n.t('Owning player'));
  custom.element.hidden = true;
  fireButton.id = 'playgroundFire';
  fireButton.title = l10n.t('Then click the 3D view');
  clearButton.title = l10n.t('Remove everything placed on the playground');
  hint.setAttribute('aria-live', 'polite');
  selectionBox.hidden = true;

  const row = (...children: (Node | string)[]) => {
    const div = element('div', undefined, 'toolbar');

    div.append(...children);
    return div;
  };

  const playerControl = element('label', undefined, 'tool-option');

  playerControl.append(l10n.t('Player '), owner, custom.element);
  section.append(
    element('div', l10n.t('Try objects and effects on this map. Nothing here is written to the map or saved.'), 'muted'),
    palette.element,
    row(fxPicker.element, fireButton),
    hint,
    list,
    details,
    row(clearButton),
  );
  container.prepend(section);

  const describeControls = () =>
    playground.instances.length
      ? l10n.t('Left-click or drag a box to select, Shift adds; right-click the ground to move, an object to attack; S stops')
      : '';

  const setMode = (next: PlaygroundMode) => {
    mode = next;
    palette.setArmed(mode?.kind === 'place' ? mode.entry : undefined);
    hint.textContent =
      mode?.kind === 'place'
        ? l10n.t('Click the 3D view to place {0}, Shift+click to place more; wheel or Q / E turns; Escape stops', mode.entry.template)
        : mode?.kind === 'fire'
          ? l10n.t('Click the 3D view to fire {0}; Escape stops', fxPicker.getValue())
          : describeControls();
    if (mode?.kind !== 'place' && !dragging) {
      setGhost(undefined);
    }
    view.getScene()?.canvas.classList.toggle('placing', !!mode);
  };

  const getHouseColour = (): Vec3 | null => {
    if (owner.value === 'custom') {
      const { red, green, blue } = custom.value;

      return [red, green, blue];
    }
    if (owner.value === '') {
      return null;
    }
    if (owner.value.startsWith('colour:')) {
      return playground.colours[Number(owner.value.slice('colour:'.length))]?.colour ?? null;
    }

    const colour = readEntry(view.getSides()[Number(owner.value)] ?? [], 'playerColor');

    return typeof colour === 'number' ? toColour(colour) : null;
  };

  const showOwners = () => {
    const kept = owner.value;
    const options = view.getSides().flatMap((side, index) => {
      const colour = readEntry(side, 'playerColor');
      const name = String(readEntry(side, 'playerName') ?? '') || l10n.t('Player {0}', index + 1);

      return typeof colour === 'number' ? [Object.assign(element('option', name), { value: String(index) })] : [];
    });

    const colours = playground.colours.map(({ name }, index) =>
      Object.assign(element('option', name), { value: `colour:${index}` }),
    );

    owner.replaceChildren(
      ...options,
      ...colours,
      Object.assign(element('option', l10n.t('Custom colour')), { value: 'custom' }),
      Object.assign(element('option', l10n.t('No house colour')), { value: '' }),
    );
    owner.value =
      isOwnerPicked && [...owner.options].some((option) => option.value === kept) ? kept : owner.options[0].value;
    custom.element.hidden = owner.value !== 'custom';
  };

  owner.onchange = () => {
    isOwnerPicked = true;
    custom.element.hidden = owner.value !== 'custom';
  };

  const getSelected = () => playground.instances.find((instance) => instance.id === playground.selected);
  const listSelection = () => playground.instances.filter((instance) => playground.selection.has(instance.id));

  const select = (ids: readonly number[], isAdded = false) => {
    if (!isAdded) {
      playground.selection.clear();
    }
    ids.forEach((id) => playground.selection.add(id));
    playground.selected = ids[0] ?? (isAdded ? playground.selected : undefined);
    if (playground.selected !== undefined && !playground.selection.has(playground.selected)) {
      playground.selected = [...playground.selection][0];
    }
    render();
    view.getScene()?.requestDraw();
    view.onSelectionChanged?.();
  };

  const remove = (instance: PlaygroundInstance) => {
    view.getPass()?.stopInstance(instance.id, true);
    playground.instances = playground.instances.filter((each) => each !== instance);
    playground.selection.delete(instance.id);
    playground.instances.forEach((each) => {
      if (each.order?.kind === 'attack' && each.order.target === instance.id) {
        giveOrder(each, undefined);
      }
    });
    if (playground.selected === instance.id) {
      playground.selected = [...playground.selection][0];
    }
    render();
    view.getScene()?.requestDraw();
    view.onSelectionChanged?.();
  };

  const place = (entry: PaletteEntry, at: Vec3, angle: number) => {
    if (playground.instances.length >= MAX_INSTANCES) {
      showNotice(l10n.t('The playground holds {0} objects at most; remove some first', MAX_INSTANCES));
      return;
    }

    const known = entry.isDummy ? undefined : findTemplate(entry.template);

    if (known?.reason) {
      showNotice(l10n.t('{0} cannot be placed: {1}', entry.template, known.reason));
      return;
    }

    const instance: PlaygroundInstance = {
      id: playground.nextId++,
      template: entry.isDummy ? TARGET_DUMMY : entry.template,
      ...(entry.isDummy ? { isDummy: true } : {}),
      position: at,
      angle,
      houseColour: entry.isDummy ? null : getHouseColour(),
      conditions: [],
    };

    playground.instances.push(instance);
    select([instance.id]);
  };

  const fire = (name: string, isList: boolean, at: Vec3) => {
    loadEffects([{ name, list: isList }]);
    const tryFire = (attempts: number) => {
      const has = (isList ? playground.library.fxLists : playground.library.systems).has(name.toLowerCase());

      if (has) {
        view.getPass()?.fireEffect(name, isList, at);
      } else if (attempts > 0) {
        setTimeout(() => tryFire(attempts - 1), 100);
      } else {
        showNotice(l10n.t('{0} was not found in any INI file read', name));
      }
    };

    tryFire(50);
  };

  const playAbility = (instance: PlaygroundInstance, abilityId: string) => {
    const template = findTemplate(instance.template);
    const scene = template?.scene;
    const ability = template?.abilities?.flatMap((group) => group.abilities).find((each) => each.id === abilityId);
    const body = scene && findBodyDraw(scene);

    if (!scene || !ability || !body) {
      return;
    }

    const shown = findComposition(instance.template, instance.conditions);
    const bodyClip = shown?.parts.find((part) => part.parent === undefined && part.draw === body)?.animation;

    view.getPass()?.stopInstance(instance.id);
    giveOrder(instance, undefined);
    loadEffects(ability.effects.map(({ kind, name }) => ({ name, list: kind === 'fxList' })));
    instance.playing = {
      ability,
      picked: pickAbilityPhases(ability, scene, body, instance.conditions, bodyClip),
      started: new Set(),
    };
    view.getScene()?.requestDraw();
  };

  const showDetails = (instance: PlaygroundInstance | undefined) => {
    if (!instance) {
      details.replaceChildren();
      return;
    }

    const title = element('h3', instance.template);
    const turn = (step: number) => () => {
      listSelection().forEach((each) => {
        giveOrder(each, { kind: 'turn', angle: (each.order?.kind === 'turn' ? each.order.angle : each.angle) + step });
      });
      view.getScene()?.requestDraw();
    };
    const left = element('button', '⟲');
    const right = element('button', '⟳');
    const stop = element('button', l10n.t('Stop'));
    const removeButton = element('button', l10n.t('Remove'));
    const go = element('button', l10n.t('Go to'));
    const count = playground.selection.size;

    left.title = l10n.t('Turn left');
    right.title = l10n.t('Turn right');
    stop.title = l10n.t('Stop what the selection is doing (S)');
    left.onclick = turn(TURN_ORDER_STEP);
    right.onclick = turn(-TURN_ORDER_STEP);
    stop.onclick = () => stopSelection();
    removeButton.title = count > 1 ? l10n.t('Remove the {0} objects selected (Delete)', count) : l10n.t('Remove (Delete)');
    removeButton.onclick = () => listSelection().forEach(remove);
    go.onclick = () => view.getScene()?.flyToPoint(instance.position);

    const buttons = row(left, right, stop, go, removeButton);
    const selected = count > 1 ? element('div', l10n.t('{0} selected; orders go to all of them', count), 'muted') : '';

    if (instance.isDummy) {
      details.replaceChildren(title, selected, element('div', l10n.t('A target to fire at, drawn by bigFS: no game object'), 'muted'), buttons);
      return;
    }

    const template = findTemplate(instance.template);
    const scene = template?.scene;

    if (!scene) {
      details.replaceChildren(title, element('div', template?.reason ?? l10n.t('Loading…'), 'muted'));
      return;
    }

    const stateSelect = element('select');

    stateSelect.setAttribute('aria-label', l10n.t('State'));
    stateSelect.append(Object.assign(element('option', l10n.t('As created')), { value: '' }));
    for (const group of groupStates(scene.states)) {
      const optgroup = element('optgroup');

      optgroup.label = group.title;
      for (const { state, at, title: stateTitle } of group.states) {
        const option = Object.assign(element('option', stateTitle), { value: String(at) });

        option.selected = readStateConditions(state).join(' ') === instance.conditions.join(' ') && instance.conditions.length > 0;
        optgroup.append(option);
      }
      stateSelect.append(optgroup);
    }
    stateSelect.onchange = () => {
      const state = stateSelect.value === '' ? undefined : scene.states[Number(stateSelect.value)];

      view.getPass()?.stopInstance(instance.id);
      instance.playing = undefined;
      instance.conditions = state ? readStateConditions(state) : [];
      view.getScene()?.requestDraw();
    };

    const abilities = element('div', undefined, 'playground-abilities');

    if (!template.abilities) {
      abilities.append(element('div', l10n.t('Listing abilities…'), 'muted'));
    } else if (!template.abilities.length) {
      abilities.append(element('div', l10n.t('No abilities or effects'), 'muted'));
    }
    for (const group of template.abilities ?? []) {
      const fold = element('details');

      fold.append(element('summary', `${group.title} (${group.abilities.length})`));
      for (const ability of group.abilities) {
        const button = element('button', `▶ ${ability.title}`, 'playground-ability');

        button.title = [ability.trigger, ability.description].filter(Boolean).join(' — ');
        button.onclick = () =>
          listSelection()
            .filter((each) => each.template.toLowerCase() === instance.template.toLowerCase())
            .forEach((each) => playAbility(each, ability.id));
        fold.append(button);
      }
      abilities.append(fold);
    }
    details.replaceChildren(
      title,
      selected,
      row(l10n.t('State '), stateSelect),
      buttons,
      element('div', l10n.t('Abilities and effects'), 'muted'),
      abilities,
    );
  };

  const render = (force = true) => {
    const selected = getSelected();
    const template = selected && !selected.isDummy ? findTemplate(selected.template) : undefined;
    const key = [
      playground.instances.map((instance) => instance.id).join(','),
      playground.selected,
      [...playground.selection].join(','),
      !!template?.scene,
      template?.abilities?.length ?? -1,
    ].join('|');

    if (!force && key === shownKey) {
      return;
    }
    shownKey = key;
    list.replaceChildren(
      ...playground.instances.map((instance) => {
        const item = element('div', undefined, 'object');
        const name = element('span', instance.template);
        const close = element('button', '×', 'icon');

        item.classList.toggle('selected', playground.selection.has(instance.id));
        close.title = l10n.t('Remove');
        close.onclick = (event) => {
          event.stopPropagation();
          remove(instance);
        };
        item.onclick = (event) => select([instance.id], event.shiftKey);
        item.append(name, close);
        return item;
      }),
    );
    clearButton.disabled = !playground.instances.length;
    if (!mode) {
      hint.textContent = describeControls();
    }
    showDetails(selected);
  };

  function setGhost(at: Vec3 | undefined, entry?: PaletteEntry) {
    const scene = view.getScene();

    playground.ghost =
      at && entry && scene
        ? {
            template: entry.template,
            isDummy: entry.isDummy,
            position: at,
            angle: ghostAngle,
            houseColour: entry.isDummy ? null : getHouseColour(),
            isPlaceable: isPlaceable(at[0], at[1], scene.getPlayableArea()),
          }
        : undefined;
    scene?.requestDraw();
  }

  const turnGhost = (step: number) => {
    ghostAngle += step;
    if (playground.ghost) {
      playground.ghost.angle = ghostAngle;
      view.getScene()?.requestDraw();
    }
  };

  const placeGhost = (entry: PaletteEntry): boolean => {
    const ghost = playground.ghost;

    if (!ghost) {
      return false;
    }
    if (!ghost.isPlaceable) {
      showNotice(l10n.t('Off the playable area: an object cannot be placed there'));
      return false;
    }
    place(entry, ghost.position, ghost.angle);
    return true;
  };

  const isOverView = (clientX: number, clientY: number) => {
    const box = view.getScene()?.canvas.getBoundingClientRect();

    return !!box && clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
  };

  let dragging: PaletteEntry | undefined;

  const drag = (entry: PaletteEntry, start: PointerEvent) => {
    if (!entry.isDummy) {
      findTemplate(entry.template);
    }
    if (!view.open3d()) {
      return;
    }
    setMode(undefined);
    dragging = entry;

    const follow = (event: PointerEvent) => {
      const ground = isOverView(event.clientX, event.clientY) ? view.getScene()?.pickGround(event.clientX, event.clientY) : undefined;

      setGhost(ground, entry);
    };
    const end = (isDropped: boolean) => (event?: PointerEvent) => {
      window.removeEventListener('pointermove', follow, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel, true);
      if (isDropped && event) {
        follow(event);
        placeGhost(entry);
      }
      dragging = undefined;
      setGhost(undefined);
      view.getScene()?.canvas.focus();
    };
    const onUp = (event: PointerEvent) => {
      event.stopPropagation();
      end(true)(event);
    };
    const onCancel = end(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      } else if (event.code === 'KeyQ' || event.code === 'KeyE') {
        turnGhost(event.code === 'KeyQ' ? TURN_STEP : -TURN_STEP);
      } else {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      turnGhost(Math.sign(event.deltaY) * -TURN_STEP);
    };

    window.addEventListener('pointermove', follow, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    follow(start);
  };

  const arm = (entry: PaletteEntry) => {
    if (!entry.isDummy) {
      findTemplate(entry.template);
    }
    view.open3d();
    setMode({ kind: 'place', entry });
  };

  const stopSelection = () => {
    listSelection().forEach((instance) => giveOrder(instance, undefined));
    view.getScene()?.requestDraw();
  };

  const loadShots = (instance: PlaygroundInstance) => {
    const weapon = getUnitCombat(instance)?.firingWeapon;

    if (!weapon) {
      return;
    }
    loadEffects(
      [weapon.fireFx, weapon.projectile?.detonationFx, weapon.projectile?.groundHitFx]
        .filter((name): name is string => !!name)
        .map((name) => ({ name, list: true })),
    );
    if (weapon.projectile) {
      findTemplate(weapon.projectile.template);
      findComposition(weapon.projectile.template, []);
    }
  };

  const command = (target: PlaygroundInstance | undefined, ground: Vec3 | undefined) => {
    const movers = listSelection().filter((instance) => !instance.isDummy && instance !== target);

    if (!movers.length) {
      return;
    }
    if (target) {
      movers.forEach((instance) => {
        loadShots(instance);
        giveOrder(instance, { kind: 'attack', target: target.id });
      });
    } else if (ground) {
      const goals = spreadAround(
        movers.map((instance) => [instance.position[0], instance.position[1]] as const),
        [ground[0], ground[1]],
      );

      movers.forEach((instance, at) => giveOrder(instance, { kind: 'move', x: goals[at][0], y: goals[at][1] }));
    }
    view.getScene()?.requestDraw();
  };

  fxPicker.element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && fxPicker.getValue()) {
      fireButton.click();
    }
  });
  fireButton.onclick = () => {
    if (!fxPicker.getValue()) {
      showNotice(l10n.t('Pick an FX list to fire'));
      return;
    }
    view.open3d();
    setMode({ kind: 'fire' });
  };
  clearButton.onclick = () => {
    playground.instances.forEach((instance) => view.getPass()?.stopInstance(instance.id, true));
    playground.instances = [];
    playground.projectiles = [];
    playground.selection.clear();
    playground.selected = undefined;
    render();
    view.getScene()?.requestDraw();
  };

  const projectObjects = (scene: TerrainScene): ProjectedObject[] =>
    playground.instances.map(({ id, position }) => ({ id, at: scene.projectToClient(position) }));

  const clickAt = (clientX: number, clientY: number, isShift: boolean) => {
    const scene = view.getScene();
    const ground = scene?.pickGround(clientX, clientY);

    if (!scene) {
      return;
    }
    if (mode?.kind === 'place') {
      const entry = mode.entry;

      if (ground) {
        setGhost(ground, entry);
        if (placeGhost(entry) && !isShift) {
          setMode(undefined);
        }
      }
      return;
    }
    if (mode?.kind === 'fire' && ground) {
      fire(fxPicker.getValue(), true, ground);
      return;
    }

    const hit = findNearestObject(projectObjects(scene), [clientX, clientY], PICK_RADIUS);

    if (hit !== undefined && isShift && playground.selection.has(hit)) {
      playground.selection.delete(hit);
      select([], true);
    } else {
      select(hit === undefined ? [] : [hit], isShift);
    }
  };

  const commandAt = (clientX: number, clientY: number) => {
    const scene = view.getScene();

    if (!scene) {
      return;
    }

    const hit = findNearestObject(projectObjects(scene), [clientX, clientY], PICK_RADIUS);
    const target = hit === undefined ? undefined : playground.instances.find((instance) => instance.id === hit);

    command(target && !playground.selection.has(target.id) ? target : undefined, scene.pickGround(clientX, clientY));
  };

  const attach = (scene: TerrainScene, setHandler: (handler: ToolHandler) => void) => {
    let press: { x: number; y: number; id: number; button: number; isBox: boolean } | undefined;
    const canvas = scene.canvas;

    canvas.parentElement?.append(selectionBox);
    selectionBox.hidden = true;
    setHandler({
      claimsPointer: (event) => event.button === 0 && !event.altKey && (!!mode || playground.instances.length > 0),
      pointerdown: (event) => {
        if ((event.button !== 0 && event.button !== 2) || (event.button === 0 && event.altKey)) {
          press = undefined;
          return;
        }
        press = { x: event.clientX, y: event.clientY, id: event.pointerId, button: event.button, isBox: false };
        if (event.button === 0 && (mode || playground.instances.length)) {
          canvas.setPointerCapture(event.pointerId);
        }
      },
      pointermove: (event) => {
        if (mode?.kind === 'place' && !press) {
          setGhost(scene.pickGround(event.clientX, event.clientY), mode.entry);
        }
        if (!press || press.button !== 0 || event.pointerId !== press.id || mode || !playground.instances.length) {
          return;
        }
        if (!press.isBox && Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP) {
          press.isBox = true;
        }
        if (press.isBox) {
          const box = toScreenBox([press.x, press.y], [event.clientX, event.clientY]);
          const parent = selectionBox.parentElement!.getBoundingClientRect();

          Object.assign(selectionBox.style, {
            left: `${box.left - parent.left}px`,
            top: `${box.top - parent.top}px`,
            width: `${box.right - box.left}px`,
            height: `${box.bottom - box.top}px`,
          });
          selectionBox.hidden = false;
        }
      },
      pointerleave: () => {
        if (mode?.kind === 'place' && !press) {
          setGhost(undefined);
        }
      },
      pointerup: (event) => {
        const done = press;

        press = undefined;
        selectionBox.hidden = true;
        if (canvas.hasPointerCapture(event.pointerId) && done?.button === 0) {
          canvas.releasePointerCapture(event.pointerId);
        }
        if (!done || event.pointerId !== done.id) {
          return;
        }

        const isClick = Math.hypot(event.clientX - done.x, event.clientY - done.y) <= CLICK_SLOP;

        if (done.button === 2) {
          if (isClick) {
            commandAt(event.clientX, event.clientY);
          }
        } else if (done.isBox) {
          select(selectInBox(projectObjects(scene), toScreenBox([done.x, done.y], [event.clientX, event.clientY])), event.shiftKey);
        } else if (isClick) {
          clickAt(event.clientX, event.clientY, event.shiftKey);
        }
      },
      keydown: (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) {
          return;
        }
        if (event.key === 'Escape' && (mode || playground.selection.size)) {
          if (mode) {
            setMode(undefined);
          } else {
            select([]);
          }
        } else if (event.key === 'Delete' && playground.selection.size) {
          listSelection().forEach(remove);
        } else if (event.code === 'KeyS' && playground.selection.size) {
          stopSelection();
        } else if ((event.code === 'KeyQ' || event.code === 'KeyE') && mode?.kind === 'place') {
          turnGhost(event.code === 'KeyQ' ? TURN_STEP : -TURN_STEP);
        } else if (event.key === 'Enter' && mode?.kind === 'place') {
          const at = scene.getGroundPoint(...(scene.getView().focus.slice(0, 2) as [number, number]));

          setGhost(at, mode.entry);
          if (placeGhost(mode.entry) && !event.shiftKey) {
            setMode(undefined);
          }
        } else {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      wheel: (event) => {
        if (mode?.kind === 'place') {
          event.preventDefault();
          event.stopImmediatePropagation();
          turnGhost(Math.sign(event.deltaY) * -TURN_STEP);
        }
      },
    });
    canvas.classList.toggle('placing', !!mode);
  };

  const openRequest = (request: PlaygroundRequest) => {
    const scene = view.open3d();

    if (!scene) {
      return;
    }

    const centre = scene.getCentre();

    if (request.template) {
      palette.setQuery(request.template);
      place({ template: request.template }, centre, 0);
    }
    if (request.effect) {
      if (request.effect.list) {
        fxPicker.setValue(request.effect.name);
      }

      const at = request.template ? scene.getGroundPoint(centre[0] + 60, centre[1]) : centre;

      fire(request.effect.name, request.effect.list, at);
    }
    scene.flyToPoint(centre);
  };

  let shownColours = 0;

  onPlaygroundChanged(() => {
    if (playground.colours.length !== shownColours) {
      shownColours = playground.colours.length;
      showOwners();
    }
    render(false);
  });
  vscode.postMessage({ kind: 'loadPlaygroundColours' });

  return {
    attach,
    openRequest,
    setTemplates: (names: readonly string[]) => palette.setChoices(names),
    setFxLists: (names: readonly string[]) => fxPicker.setChoices(names),
    showOwners,
    stop: () => setMode(undefined),
    isDragging: () => !!dragging,
    isPlacing: () => !!mode,
    hasSelection: () => playground.selection.size > 0,
    clearSelection: () => select([]),
    listSelection,
    removeSelection: () => listSelection().forEach(remove),
    selectAll: () => select(playground.instances.map((instance) => instance.id)),
    playerControl,
    restore: (instances: readonly KeptInstance[]) => {
      playground.instances = instances.map((instance) => ({ ...instance, position: [...instance.position], conditions: [...instance.conditions] }));
      playground.nextId = Math.max(playground.nextId, ...instances.map((instance) => instance.id + 1));
      select([]);
    },
  };
};
