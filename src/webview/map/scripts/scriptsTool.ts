import type { PlaySoundRequest } from '../../../core/soundClip';
import { element } from '../../shared/element';
import { indexScripts, listCounterNames, listScriptReferrers, type ScriptEntry, type ScriptIndex, type UsedName } from '../../../game/mapScripts/indexScripts';
import { createScriptItemFinder, getMiddle, listScriptItems, type ScriptItem, type ScriptPoint } from '../../../game/mapScripts/listScriptItems';
import { toBareName, toUseKey } from '../../../game/mapScripts/scriptUses';
import type { ScriptLine } from '../../../game/mapScripts/scriptNodes';
import type { ScriptInfo } from '../../../game/mapScripts/readScriptInfo';
import type { SentenceValue } from '../../../game/mapScripts/describeScript';
import type { MapView } from '../protocol';
import type { ScriptChoices } from '../../../game/mapScripts/listScriptChoices';
import type { MapEdit } from '../../../formats/map/mapEdit';
import { applyScriptEdits, type ScriptEdit } from '../../../formats/map/mapScriptEdit';
import type { MapScriptNode } from '../../../formats/map/mapFile';
import { buildCallCatalogue, readScriptVersions, type CallEntry } from '../../../game/mapScripts/callCatalogue';
import { listPlayerScriptNames } from '../../../game/mapScripts/editScripts';
import { pickRecipeName, type RecipeAnswers, type RecipeContext, type RecipeId, type RecipeResult } from '../../../game/mapScripts/scriptRecipes';
import { openMenu, type MenuEntry, type MenuPlace } from '../../shared/popupMenu';
import { getObjectName, getOwner, isWaypoint, roundTo } from '../mapModel';
import { getNextWaypointId, WAYPOINT_TEMPLATE } from '../waypointEdits';
import { createScriptEditing, listOutermost, type ScriptPlace } from './scriptEditing';
import { createMapPicker, isInsideCorners, type PickResult } from './pickOnMap';
import { createRecipeView } from './recipeView';
import { closePopover, openPopover } from './popover';
import type { ChoiceSources } from '../../../game/mapScripts/listScriptChoices';
import type { PickedValue, ValuePickerHost } from './valuePicker';
import { createScriptList, type ScriptListCommand } from './scriptList';
import { createScriptView, type ScriptViewSubject } from './scriptView';
import { createProblemsDock } from './problemsDock';
import { createTestSession, type TestSession } from './testSession';
import { createTestDock } from './testDock';
import { createTestUnits } from './testUnits';
import { refreshTestParts } from './testSwitches';
import { paintLabel, type GroundProjection } from '../editPaint';
import type { PlaygroundInstance } from '../playgroundStore';
import { createSoundButton } from '../../shared/createSoundButton';
import type { ScriptPicture } from './scriptHighlights';
import { l10n } from '../../../core/l10n';

export interface ScriptsToolHost {
  getMap(): MapView;
  isReadOnly(): boolean;
  getSelectedThings(): { kind: ScriptItem['kind']; name: string }[];
  sendEdit(edit: MapEdit & { label: string }): void;
  setScripts(scripts: MapView['scripts']): void;
  activate(): void;
  post(message: { kind: 'loadScriptChoices' } | { kind: 'openScriptText'; path: number[] } | { kind: 'addMapString'; label: string; text: string } | { kind: 'writeClipboard'; text: string } | { kind: 'readClipboard' }): void;
  notify(message: string): void;
  goTo(x: number, y: number): void;
  redraw(): void;
  showPanel(panel: 'info' | 'objects'): void;
  postSound(request: PlaySoundRequest): void;
  announce(text: string): void;
  readonly testDock: HTMLElement;
}

export interface ScriptsTool {
  readonly list: HTMLElement;
  readonly view: HTMLElement;
  readonly options: HTMLElement;
  setActive(on: boolean): void;
  update(): void;
  setInfo(info: ScriptInfo): void;
  setChoices(choices: ScriptChoices): void;
  receiveClipboard(text: string): boolean;
  listMapEntries(x: number, y: number, reach: number): MenuEntry[];
  countScripts(): number;
  getPicture(): ScriptPicture | undefined;
  paintTest(context: CanvasRenderingContext2D, project: GroundProjection): void;
  listTestModels(groundHeight: (x: number, y: number) => number): PlaygroundInstance[];
  listTestPlaced(): number[];
  sendTestUnits(x: number, y: number): boolean;
  toggleTest(): void;
  pauseTest(): void;
  open(path: readonly number[], line?: ScriptLine): void;
  follow(path: readonly number[]): void;
  pick(x: number, y: number, reach: number): void;
  find(): void;
  keydown(event: KeyboardEvent): boolean;
}

const isInside = ([x, y]: ScriptPoint, corners: readonly ScriptPoint[]): boolean =>
  corners.reduce((inside, [ax, ay], at) => {
    const [bx, by] = corners[(at + 1) % corners.length];

    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
  }, false);

const readProperty = (object: MapView['objects'][number] | undefined, key: string): string => String(object?.properties.find((entry) => entry.key === key)?.value.value ?? '');

export const createScriptsTool = (dockElement: HTMLElement, host: ScriptsToolHost): ScriptsTool => {
  let indexed: { map: MapView; info: ScriptInfo | undefined; index: ScriptIndex; finder: ReturnType<typeof createScriptItemFinder> } | undefined;
  let info: ScriptInfo | undefined;
  let isActive = false;
  let choices: ScriptChoices | undefined;
  let hasAskedChoices = false;
  let catalogue: { info: ScriptInfo | undefined; entries: CallEntry[] } | undefined;
  let pasteAt: ScriptPlace | undefined;
  let subject: ScriptViewSubject | undefined;
  const past: ScriptViewSubject[] = [];
  const future: ScriptViewSubject[] = [];
  let picture: ScriptPicture = { items: [], arrows: [] };

  const getData = () => {
    const map = host.getMap();

    if (indexed?.map !== map || indexed.info !== info) {
      indexed = { map, info, index: indexScripts(map, info), finder: createScriptItemFinder(map) };
    }
    return indexed;
  };
  const getIndex = () => getData().index;
  const getSelectedKey = () => (subject?.kind === 'script' ? subject.key : undefined);
  const getSelectedEntry = () => (subject?.kind === 'script' ? getIndex().byKey.get(subject.key) : undefined);
  const getCatalogue = (): CallEntry[] => {
    if (!catalogue || catalogue.info !== info) {
      catalogue = { info, entries: buildCallCatalogue(info?.help ?? {}) };
    }
    return catalogue.entries;
  };
  const askChoices = () => {
    if (!hasAskedChoices) {
      hasAskedChoices = true;
      host.post({ kind: 'loadScriptChoices' });
    }
  };
  const getSources = (type: number, side: string): ChoiceSources => {
    askChoices();
    return { map: host.getMap(), index: getIndex(), ini: choices, type, side };
  };

  const commit = (edit: MapEdit & { label: string }, scripts: ScriptEdit[]) => {
    if (host.isReadOnly()) {
      return;
    }
    if (scripts.length) {
      host.setScripts(applyScriptEdits(host.getMap().scripts as MapScriptNode[][], scripts) as MapView['scripts']);
    }
    host.sendEdit(edit);
    if (scripts.length) {
      update();
    }
  };
  const editing = createScriptEditing({
    getMap: () => host.getMap(),
    getIndex,
    commit,
    select(keys) {
      if (keys.length) {
        openKey(keys[0]);
        list.select(keys);
      }
    },
    notify: (message) => host.notify(message),
  });

  const toPicked = (result: PickResult, kind: string, side: string): PickedValue => {
    const map = host.getMap();
    const taken = (key: string) => new Set(map.objects.map((object) => readProperty(object, key)).filter(Boolean));

    if (result.kind === 'name') {
      if (kind !== 'team') {
        return { name: result.name, edits: [] };
      }

      const team = map.teams.find((entries) => entries.some((entry) => entry.key === 'teamName' && entry.value.value === result.name));
      const owner = String(team?.find((entry) => entry.key === 'teamOwner')?.value.value ?? side);

      return { name: owner === side ? result.name : `${owner}/${result.name}`, edits: [] };
    }
    if (result.kind === 'unnamed') {
      const name = pickRecipeName(l10n.t('Target'), taken('objectName'));

      return { name, edits: [{ kind: 'property', owner: { object: result.object }, key: 'objectName', value: { type: 'string', value: name } }] };
    }
    if (result.kind === 'area') {
      const name = pickRecipeName(l10n.t('Area'), new Set(map.triggerAreas.map((area) => area.name)));

      return { name, edits: [{ kind: 'areaAdd', name, points: result.points }] };
    }
    if (kind === 'position') {
      return { position: [result.x, result.y], edits: [] };
    }

    const name = pickRecipeName(l10n.t('Waypoint'), taken('waypointName'));

    return {
      name,
      edits: [
        {
          kind: 'objectAdd',
          template: WAYPOINT_TEMPLATE,
          x: roundTo(result.x),
          y: roundTo(result.y),
          flags: 0,
          properties: [
            { key: 'waypointID', value: { type: 'int', value: getNextWaypointId(map.objects) } },
            { key: 'waypointName', value: { type: 'string', value: name } },
          ],
        },
      ],
    };
  };

  const mapPicker = createMapPicker({ getMap: () => host.getMap(), redraw: () => draw(), announce: (text) => host.announce(text) });

  const createTeam = (anchor: HTMLElement, side: string, done: (name: string, edits: MapEdit[]) => void) => {
    openPopover(anchor, l10n.t('New team'), (box, close) => {
      const map = host.getMap();
      const form = element('form', undefined, 'script-form column');
      const teamNames = new Set(map.teams.map((team) => String(team.find((entry) => entry.key === 'teamName')?.value.value ?? '')));
      const name = element('input');
      const owner = element('select');
      const template = element('input');
      const count = element('input');
      const known = element('datalist');
      const ok = element('button', l10n.t('Create team'), 'script-button');
      const field = (label: string, control: HTMLElement) => {
        const row = element('label', undefined, 'script-field');

        control.setAttribute('aria-label', label);
        row.append(element('span', label), control);
        return row;
      };

      name.value = pickRecipeName(l10n.t('Team'), teamNames);
      owner.append(...getIndex().sides.filter(Boolean).map((player) => new Option(player, player)));
      owner.value = side || owner.options[0]?.value || '';
      known.id = 'script-team-templates';
      known.append(...(choices?.templates ?? []).map((value) => new Option(value)));
      template.setAttribute('list', known.id);
      count.type = 'number';
      count.min = '1';
      count.max = '999';
      count.value = '1';
      ok.type = 'submit';
      form.append(field(l10n.t('Name'), name), field(l10n.t('Player'), owner), field(l10n.t('Unit type (leave empty for none)'), template), field(l10n.t('How many'), count), known, ok);
      form.onsubmit = (event) => {
        event.preventDefault();

        const chosen = name.value.trim();

        if (!chosen || chosen.includes('/') || teamNames.has(chosen)) {
          host.notify(l10n.t('A team needs a name no other team has, without a slash'));
          return;
        }
        close();
        done(owner.value === side ? chosen : `${owner.value}/${chosen}`, [
          {
            kind: 'teamAdd',
            name: chosen,
            owner: owner.value,
            units: template.value.trim() ? [{ template: template.value.trim(), count: Math.max(1, Math.min(999, Math.round(Number(count.value) || 1))) }] : [],
          },
        ]);
      };
      box.append(element('div', l10n.t('New team'), 'script-popover-title'), form);
      askChoices();
    });
  };

  const createText = (anchor: HTMLElement, done: (name: string, edits: MapEdit[]) => void) => {
    openPopover(anchor, l10n.t('New text'), (box, close) => {
      const form = element('form', undefined, 'script-form column');
      const label = element('input');
      const text = element('textarea');
      const ok = element('button', l10n.t('Add text'), 'script-button');

      label.value = `SCRIPT:Message${(choices?.labels.filter((entry) => /^script:message\d+$/i.test(entry.label)).length ?? 0) + 1}`;
      label.setAttribute('aria-label', l10n.t('Label'));
      text.rows = 3;
      text.placeholder = l10n.t('What the message says');
      text.setAttribute('aria-label', l10n.t('Text'));
      ok.type = 'submit';
      form.append(label, text, ok);
      form.onsubmit = (event) => {
        event.preventDefault();

        const chosen = label.value.trim();

        if (!chosen || !text.value.trim()) {
          return;
        }
        close();
        host.post({ kind: 'addMapString', label: chosen, text: text.value });
        done(chosen, []);
      };
      box.append(element('div', l10n.t('New text in map.str'), 'script-popover-title'), form);
    });
  };

  const pickerHost: ValuePickerHost = {
    getSources,
    postSound: (request) => host.postSound(request),
    pickOnMap(kind, side, done) {
      host.showPanel('objects');
      mapPicker.start(kind, (result) => done(toPicked(result, kind, side)));
    },
    createNew(kind, anchor, side, done) {
      (kind === 'team' ? (a: HTMLElement) => createTeam(a, side, done) : (a: HTMLElement) => createText(a, done))(anchor);
    },
  };

  const getRecipeContext = (): RecipeContext => {
    const map = host.getMap();
    const read = (entries: MapView['teams'][number], key: string) => String(entries.find((entry) => entry.key === key)?.value.value ?? '');
    const names = (key: string) => new Set(map.objects.map((object) => readProperty(object, key)).filter(Boolean));

    askChoices();
    return {
      catalogue: getCatalogue(),
      versions: readScriptVersions(map.scripts),
      sides: getIndex().sides,
      scriptNames: map.scripts.map((nodes) => listPlayerScriptNames(nodes)),
      listLengths: map.scripts.map((nodes) => nodes.length),
      teams: new Map(map.teams.map((team) => [read(team, 'teamName'), read(team, 'teamOwner')])),
      waypointNames: names('waypointName'),
      areaNames: new Set(map.triggerAreas.map((area) => area.name)),
      unitNames: names('objectName'),
      counterNames: listCounterNames(getIndex()),
      objectCount: map.objects.length,
      nextWaypointId: getNextWaypointId(map.objects),
      waypointTemplate: WAYPOINT_TEMPLATE,
    };
  };

  const closeRecipe = () => {
    mapPicker.cancel();
    subject = past.pop();
    show();
    host.showPanel('info');
  };
  const recipeView = createRecipeView({
    getContext: getRecipeContext,
    getSources,
    picker: mapPicker,
    notify: (message) => host.notify(message),
    close: closeRecipe,
    finish(result: RecipeResult) {
      const scripts = result.edits.filter((edit): edit is MapEdit & ScriptEdit => edit.kind === 'scriptInsert');

      subject = undefined;
      commit({ kind: 'batch', edits: result.edits, label: result.label }, scripts);
      openKey(`${result.open.slot}/${result.open.index}`);
    },
  });
  const startRecipe = (recipe?: RecipeId, answers?: RecipeAnswers) => {
    if (host.isReadOnly()) {
      return;
    }
    host.activate();
    askChoices();
    recipeView.start(recipe, answers);
    go({ kind: 'recipe' });
    host.showPanel('objects');
  };

  const getNewSlot = () => getSelectedEntry()?.path[0] ?? list.getPlayer() ?? 0;

  const createNode = (kind: 'script' | 'group' | 'recipe') => {
    if (host.isReadOnly()) {
      return;
    }
    if (kind === 'recipe') {
      startRecipe();
      return;
    }

    const place = editing.findPlace(getSelectedEntry(), getNewSlot());

    if (kind === 'script') {
      editing.addScript(place);
    } else {
      editing.addGroup(place);
    }
  };

  const listEntries = (keys: readonly string[]) => keys.flatMap((key) => getIndex().byKey.get(key) ?? []);

  const deleteEntries = (keys: readonly string[]) => {
    const entries = listOutermost(listEntries(keys));
    const referrers = listScriptReferrers(getIndex(), entries).map((name) => name ?? l10n.t('a team'));

    if (!entries.length) {
      return;
    }
    if (!referrers.length) {
      editing.delete(entries);
      return;
    }
    openPopover(list.element, l10n.t('Delete scripts'), (box, close) => {
      const remove = element('button', l10n.t('Delete anyway'), 'script-button');
      const keep = element('button', l10n.t('Keep'), 'script-button');

      remove.type = keep.type = 'button';
      remove.onclick = () => {
        close();
        editing.delete(listOutermost(listEntries(keys)));
      };
      keep.onclick = close;
      box.append(
        element('div', l10n.t('These name what you delete:'), 'script-popover-title'),
        ...referrers.slice(0, 8).map((name) => element('div', name)),
        ...(referrers.length > 8 ? [element('div', l10n.t('and {0} more', referrers.length - 8), 'script-where')] : []),
        remove,
        keep,
      );
    });
  };

  const command = (name: ScriptListCommand, keys: string[]) => {
    const entries = listEntries(keys);
    const [first] = entries;

    if (name === 'paste') {
      pasteAt = editing.findPlace(first, getNewSlot());
      host.post({ kind: 'readClipboard' });
      return;
    }
    if (!first) {
      return;
    }
    if (name === 'copy' || name === 'cut') {
      host.post({ kind: 'writeClipboard', text: editing.copy(entries) });
      host.announce(l10n.t('Copied {0}', first.node.name));
      if (name === 'cut') {
        editing.delete(listOutermost(entries));
      }
    } else if (name === 'delete') {
      deleteEntries(keys);
    } else if (name === 'duplicate') {
      editing.duplicate(entries);
    } else if (name === 'up' || name === 'down') {
      editing.step(first, name === 'up' ? -1 : 1);
    } else {
      openKey(first.key);
      view.startRename();
    }
  };

  const openListMenu = (keys: string[], at: MenuPlace, returnTo: HTMLElement) => {
    const entries = listEntries(keys);
    const [first] = entries;
    const canEdit = !host.isReadOnly();
    const isOn = entries.every((entry) => entry.node.active);
    const menu: MenuEntry[] = canEdit
      ? [
          { label: l10n.t('New script'), run: () => createNode('script') },
          { label: l10n.t('New group'), run: () => createNode('group') },
          { label: l10n.t('From recipe…'), run: () => createNode('recipe') },
        ]
      : [];

    if (first) {
      menu.push(
        ...(canEdit ? (['separator'] as MenuEntry[]) : []),
        ...(canEdit
          ? [
              { label: l10n.t('Rename'), key: 'F2', run: () => command('rename', keys), enabled: entries.length === 1 },
              { label: l10n.t('Duplicate'), key: l10n.t('Ctrl+D'), run: () => command('duplicate', keys) },
              { label: l10n.t('Cut'), key: l10n.t('Ctrl+X'), run: () => command('cut', keys) },
            ]
          : []),
        { label: l10n.t('Copy'), key: l10n.t('Ctrl+C'), run: () => command('copy', keys) },
        ...(canEdit
          ? [
              { label: l10n.t('Paste'), key: l10n.t('Ctrl+V'), run: () => command('paste', keys) },
              {
                label: isOn ? l10n.t('Switch off') : l10n.t('Switch on'),
                run: () =>
                  editing.setMany(
                    listEntries(keys).map((entry) => ({ entry, node: { ...entry.node, active: !isOn } })),
                    isOn ? l10n.t('Turn script off') : l10n.t('Turn script on'),
                  ),
              },
            ]
          : []),
        { label: l10n.t('Open as text'), run: () => host.post({ kind: 'openScriptText', path: first.path }), enabled: entries.length === 1 },
        {
          label: l10n.t('Find uses'),
          run: () => showUses({ family: 'script', name: first.node.name, key: toUseKey('script', first.node.name, first.side) }),
        },
        ...(canEdit ? [{ label: l10n.t('Delete'), key: l10n.t('Del'), run: () => command('delete', keys) }] : []),
      );
    } else if (canEdit) {
      menu.push({ label: l10n.t('Paste'), run: () => command('paste', []) });
    }
    openMenu(menu, at, returnTo);
  };

  const dropEntries = (keys: string[], target: string, where: 'before' | 'after' | 'inside') => {
    const entries = listOutermost(listEntries(keys));

    if (target.startsWith('player:')) {
      editing.move(entries, editing.findPlace(undefined, Number(target.slice('player:'.length))));
      return;
    }

    const entry = getIndex().byKey.get(target);

    if (!entry) {
      return;
    }

    const at = entry.path[entry.path.length - 1];

    editing.move(
      entries,
      where === 'inside' && entry.node.kind === 'group' ? { parent: entry.path, index: entry.node.children.length } : { parent: entry.path.slice(0, -1), index: at + (where === 'after' ? 1 : 0) },
    );
  };

  const readPicture = () => {
    const entry = getSelectedEntry();

    picture = entry ? listScriptItems(entry, getData().finder) : { items: [], arrows: [] };
  };

  const draw = () => {
    readPicture();

    const corners = mapPicker.getCorners();

    if (corners.length) {
      picture.items.push({ kind: 'area', name: '', points: [...corners], objects: [], lines: [] });
    }
    host.redraw();
  };

  const show = () => {
    const isRecipe = subject?.kind === 'recipe';

    view.element.hidden = isRecipe;
    recipeView.element.hidden = !isRecipe;
    if (isRecipe) {
      recipeView.update();
    } else {
      view.show(subject);
    }
    list.update();
    draw();
  };

  const go = (next: ScriptViewSubject) => {
    if (subject && JSON.stringify(subject) !== JSON.stringify(next)) {
      past.push(subject);
      future.length = 0;
    }
    subject = next;
    show();
  };

  const openKey = (key: string, line?: ScriptLine) => {
    go({ kind: 'script', key, line });
    list.reveal(key);
    host.showPanel('objects');

    const entry = getIndex().byKey.get(key);

    if (entry) {
      host.announce(l10n.t('Script {0}', entry.node.name));
    }
  };

  const showUses = (used: UsedName) => {
    go({ kind: 'uses', used });
    host.showPanel('objects');
  };

  const goToItem = (item: ScriptItem) => {
    picture.focus = { item };
    if (item.points.length) {
      host.goTo(...getMiddle(item.points));
      host.announce(l10n.t('{0} at {1}, {2}', item.name, Math.round(getMiddle(item.points)[0]), Math.round(getMiddle(item.points)[1])));
    }
    host.redraw();
  };

  const follow = ({ value }: SentenceValue): boolean => {
    const name = toBareName(value.raw);
    const entry = subject?.kind === 'script' ? getIndex().byKey.get(subject.key) : undefined;

    if (value.kind === 'script') {
      const target = getIndex().entries.find((other) => other.node.name === name);

      if (target) {
        openKey(target.key);
      }
      return !!target;
    }
    if (value.kind === 'flag' || value.kind === 'counter' || value.kind === 'timer') {
      const slash = value.raw.indexOf('/');
      const owner = slash < 0 ? (entry?.side ?? '') : value.raw.slice(0, slash);

      showUses({ family: value.kind, name, key: `${value.kind === 'flag' ? 'flag' : 'counter'}:${owner}/${name}` });
      return true;
    }

    const item = picture.items.find((candidate) => candidate.kind === value.kind && candidate.name === name);

    if (item) {
      goToItem(item);
      return true;
    }
    host.announce(l10n.t('"{0}" has no place on the map', name));
    return false;
  };

  const list = createScriptList({
    getIndex,
    isReadOnly: () => host.isReadOnly(),
    create: createNode,
    command,
    drop: dropEntries,
    openMenu: openListMenu,
    getSelected: getSelectedKey,
    getSelectionMatcher() {
      const things = host.getSelectedThings();

      return things.length ? (entry: ScriptEntry) => things.some((thing) => entry.lines.some((line) => line.values.some((value) => value.kind === thing.kind && toBareName(value.raw) === thing.name))) : undefined;
    },
    select: openKey,
    showProblems: () => dock.toggle(),
    getTest,
  });
  const view = createScriptView({
    getIndex,
    getHelp: (call) => info?.help[call],
    isReadOnly: () => host.isReadOnly(),
    editing,
    picker: pickerHost,
    getCatalogue,
    open: (key) => openKey(key),
    follow,
    showUses,
    hover(line) {
      picture.focus = line && { line };
      host.redraw();
    },
    postSound: (request) => host.postSound(request),
    openText: (path) => host.post({ kind: 'openScriptText', path }),
    showList: () => host.showPanel('info'),
    back() {
      const previous = past.pop();

      if (previous && subject) {
        future.push(subject);
        subject = previous;
        show();
      }
    },
    forward() {
      const next = future.pop();

      if (next && subject) {
        past.push(subject);
        subject = next;
        show();
      }
    },
    canGoBack: () => past.length > 0,
    canGoForward: () => future.length > 0,
    getTest: () => (getTest() ? { session, follow, showUses } : undefined),
  });
  const dock = createProblemsDock(dockElement, { getIndex, open: openKey });
  const session: TestSession = createTestSession({
    getScripts: () => {
      const map = host.getMap();

      return { lists: map.scripts as MapScriptNode[][], source: map };
    },
    getIndex,
    changed: () => showTest(),
    announce: (text) => host.announce(text),
    findMessage: (label) => choices?.labels.find((entry) => entry.label.toLowerCase() === label.toLowerCase())?.text,
  });
  const testUnits = createTestUnits(session, () => showTest(), () => host.getMap());
  const testDock = createTestDock(host.testDock, {
    session,
    getIndex,
    open: openKey,
    units: testUnits,
    createPlayButton: (name) => createSoundButton(name, (request) => host.postSound(request), 'script-sound'),
  });
  function getTest() {
    return session.getState() === 'idle' ? undefined : session;
  }
  const options = element('span', undefined, 'script-options');
  const testButton = element('button', undefined, 'script-button');
  const testState = element('span', undefined, 'test-chip');
  const forced = element('button', undefined, 'test-chip forced');
  let shownTest = '';
  const newButton = element('button', l10n.t('＋ New ▾'), 'script-button');
  const problemsButton = element('button', undefined, 'script-button');

  newButton.type = problemsButton.type = 'button';
  newButton.title = l10n.t('New script, group or recipe');
  newButton.onclick = () =>
    openMenu(
      [
        { label: l10n.t('From recipe…'), run: () => createNode('recipe') },
        { label: l10n.t('New script'), run: () => createNode('script') },
        { label: l10n.t('New group'), run: () => createNode('group') },
      ],
      { below: newButton },
      newButton,
    );
  problemsButton.onclick = () => dock.toggle();
  testButton.type = forced.type = 'button';
  testButton.onclick = () => (session.getState() === 'idle' ? startTest() : session.stop());
  forced.onclick = () => testDock.showOverrides();
  testState.setAttribute('role', 'status');
  options.append(newButton, problemsButton, testButton, testState, forced);

  const startTest = () => {
    askChoices();
    dock.close();
    session.start();
  };

  const showTest = () => {
    const state = session.getState();
    const count = session.listOverrides().length;
    const run = session.getRun();

    testButton.textContent = state === 'idle' ? l10n.t('▶ Test') : l10n.t('■ Stop test');
    testButton.title = state === 'idle' ? l10n.t('Run the scripts here, roughly, to try them (Ctrl+Enter)') : l10n.t('End the test');
    testState.hidden = state === 'idle';
    testState.textContent = state === 'running' ? l10n.t('● Test run') : l10n.t('❚❚ Paused');
    testState.classList.toggle('holds', state === 'running');
    forced.hidden = state === 'idle' || !count;
    forced.textContent = l10n.t('📌 {0} forced', count);
    if (!isActive) {
      return;
    }
    testDock.update();

    const badges = state === 'idle' ? '' : JSON.stringify([count, getIndex().entries.map((entry) => entry.node.kind === 'script' && [run!.getStatus(entry.key)?.isOn, run!.getStatus(entry.key)?.lastRun !== undefined, session.isForced(entry)])]);

    if ((shownTest === '') !== (badges === '')) {
      shownTest = badges;
      view.show(subject?.kind === 'recipe' ? undefined : subject);
      list.update();
    } else {
      if (badges !== shownTest) {
        shownTest = badges;
        list.update();
      }
      refreshTestParts(view.element);
    }
    host.redraw();
  };

  function update() {
    const problems = getIndex().problems.filter((problem) => problem.severity !== 'note').length;

    newButton.hidden = host.isReadOnly();
    problemsButton.replaceChildren('⚠ ', element('span', l10n.t('Problems'), 'script-word'), ` ${problems}`);
    problemsButton.setAttribute('aria-label', l10n.t('Problems: {0}. Opens the list under the map', problems));
    problemsButton.title = l10n.t('Lists what is wrong with the map\'s scripts');
    session.noteScripts();
    if (isActive) {
      show();
      dock.update();
      showTest();
    }
  }

  const testKeydown = (event: KeyboardEvent): boolean => {
    const isTyping = /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as Element).tagName);
    const isCommand = event.ctrlKey || event.metaKey;

    if (isCommand && event.key === 'Enter' && !isTyping) {
      if (session.getState() === 'idle') {
        startTest();
      } else {
        session.toggle();
      }
      return true;
    }
    if (!getTest() || isTyping) {
      return false;
    }
    if (event.code === 'Comma' && !isCommand && !event.altKey) {
      if (event.shiftKey) {
        session.nextScript();
      } else {
        session.step();
      }
      return true;
    }
    return testUnits.keydown(event);
  };

  const viewBox = element('div');

  recipeView.element.hidden = true;
  viewBox.append(view.element, recipeView.element);

  showTest();
  return {
    list: list.element,
    view: viewBox,
    options,
    setActive(on) {
      isActive = on;
      if (on) {
        update();
      } else {
        session.pause();
        host.testDock.hidden = true;
        dock.close();
        mapPicker.cancel();
        closePopover();
      }
    },
    update,
    setInfo(next) {
      info = next;
      update();
    },
    setChoices(next) {
      choices = next;
      window.dispatchEvent(new Event('bigfs-script-choices'));
      if (subject?.kind === 'recipe') {
        recipeView.update();
      }
    },
    receiveClipboard(text) {
      const place = pasteAt;

      pasteAt = undefined;
      if (!place) {
        return false;
      }
      if (!editing.paste(text, place)) {
        host.notify(l10n.t('The clipboard does not hold scripts. Copy a script first.'));
      }
      return true;
    },
    listMapEntries(x, y, reach) {
      if (host.isReadOnly()) {
        return [];
      }

      const map = host.getMap();
      const near = map.objects
        .map((object, index) => ({ object, index, distance: Math.hypot(object.x - x, object.y - y) }))
        .filter(({ distance }) => distance <= reach)
        .sort((first, second) => first.distance - second.distance)[0];
      const area = map.triggerAreas.find((candidate) => isInsideCorners(x, y, candidate.points as [number, number][]));
      const uses = (family: string, name: string): MenuEntry => ({
        label: l10n.t('Scripts using {0}', name),
        run: () => {
          host.activate();
          showUses({ family, name, key: `${family}:${name}` });
        },
      });

      if (near && isWaypoint(near.object)) {
        const name = getObjectName(near.object);

        return name
          ? [{ label: l10n.t('Send reinforcements here…'), run: () => startRecipe('reinforce', { to: { name } }) }, uses('waypoint', name)]
          : [];
      }
      if (near) {
        const name = getObjectName(near.object);
        const team = toBareName(getOwner(near.object));

        return [
          { label: l10n.t('When this is destroyed…'), run: () => startRecipe('destroyed', { unit: name ? { name } : { name: '', object: near.index } }) },
          ...(name ? [uses('unit', name)] : []),
          ...(team ? [uses('team', team)] : []),
        ];
      }
      return [
        ...(area
          ? [
              { label: l10n.t('When someone enters {0}…', area.name), run: () => startRecipe('areaEnter', { area: { name: area.name }, leaves: false }) },
              { label: l10n.t('When a team leaves {0}…', area.name), run: () => startRecipe('areaEnter', { area: { name: area.name }, leaves: true, who: 'team' }) },
              uses('area', area.name),
            ]
          : []),
        { label: l10n.t('Ambush here…'), run: () => startRecipe('ambush', { from: { x: roundTo(x), y: roundTo(y) } }) },
      ];
    },
    countScripts: () => getIndex().entries.filter((entry) => entry.node.kind === 'script').length,
    getPicture() {
      if (!isActive) {
        return undefined;
      }
      return getTest() ? { ...picture, items: picture.items.filter((item) => item.kind !== 'unit' && item.kind !== 'team') } : picture;
    },
    paintTest(context, project) {
      if (isActive && getTest()) {
        testUnits.paint(context, project);

        const camera = session.getRun()?.getPresentation().camera;
        const at = camera && project(camera.x, camera.y);

        if (at) {
          paintLabel(context, l10n.t('🎥 Camera'), [at[0], at[1]], '#ffd24a');
        }
      }
    },
    listTestModels: (groundHeight) => (isActive && getTest() ? testUnits.listModels(groundHeight) : []),
    listTestPlaced: () => (isActive && getTest() ? testUnits.listPlaced() : []),
    sendTestUnits: (x, y) => !!getTest() && testUnits.send(x, y),
    toggleTest() {
      if (session.getState() === 'idle') {
        startTest();
      } else {
        session.toggle();
      }
    },
    pauseTest: () => session.pause(),
    open(path, line) {
      openKey(path.join('/'), line);
    },
    follow(path) {
      const key = path.join('/');

      if (getIndex().byKey.has(key)) {
        go({ kind: 'script', key, line: undefined });
        list.reveal(key);
      }
    },
    pick(x, y, reach) {
      if (mapPicker.isPicking()) {
        mapPicker.pick(x, y, reach);
        return;
      }

      const near = (item: { points: readonly ScriptPoint[] }) => item.points.some(([px, py]) => Math.hypot(px - x, py - y) <= reach);
      const hit =
        picture.items.find((item) => item.kind !== 'area' && near(item)) ??
        picture.items.find((item) => item.kind === 'area' && isInside([x, y], item.points));

      if (subject?.kind === 'recipe' || (getTest() && testUnits.pick(x, y, reach))) {
        return;
      }
      if (hit && subject?.kind === 'script') {
        picture.focus = { item: hit };
        subject = { ...subject, line: hit.lines[0] };
        view.show(subject);
        host.showPanel('objects');
        host.redraw();
        return;
      }

      const map = host.getMap();
      const object = map.objects
        .map((candidate) => ({ candidate, distance: Math.hypot(candidate.x - x, candidate.y - y) }))
        .filter(({ distance }) => distance <= reach)
        .sort((first, second) => first.distance - second.distance)[0]?.candidate;
      const read = (key: string) => String(object?.properties.find((entry) => entry.key === key)?.value.value ?? '');
      const area = map.triggerAreas.find((candidate) => isInside([x, y], candidate.points as ScriptPoint[]));
      const found: [string, string] | undefined = read('objectName')
        ? ['unit', read('objectName')]
        : read('waypointName')
          ? ['waypoint', read('waypointName')]
          : read('originalOwner') && toBareName(read('originalOwner'))
            ? ['team', toBareName(read('originalOwner'))]
            : area
              ? ['area', area.name]
              : undefined;

      if (found) {
        showUses({ family: found[0], name: found[1], key: `${found[0]}:${found[1]}` });
      }
    },
    find() {
      host.showPanel('info');
      list.focusSearch();
    },
    keydown(event) {
      const field = event.target as HTMLInputElement;

      if (isActive && (mapPicker.keydown(event) || view.keydown(event))) {
        return true;
      }
      if (isActive && testKeydown(event)) {
        return true;
      }

      if (event.key === 'Escape' && field.type === 'search' && field.value && list.element.contains(field)) {
        field.value = '';
        field.dispatchEvent(new Event('input'));
        return true;
      }
      if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const [from, into] = event.key === 'ArrowLeft' ? [past, future] : [future, past];
        const next = from.pop();

        if (next && subject) {
          into.push(subject);
          subject = next;
          show();
        }
        return true;
      }
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((event.target as Element).tagName)) {
        host.showPanel('info');
        list.focusSearch();
        return true;
      }
      return false;
    },
  };
};
