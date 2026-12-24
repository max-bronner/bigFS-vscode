import { countScripts } from '../shared/scriptTreeText';
import { captureFocus } from '../shared/captureFocus';
import { element } from '../shared/element';
import { createDictTable } from './dictionary';
import { createEnvironmentSection, createLightEditor, createLightingSection } from './lightingSection';
import { info } from './elements';
import { createMapCheckSection, getMapCheckReport } from './mapCheckView';
import { isStart, isWaypoint } from './mapModel';
import { sendEdit } from './messaging';
import { createPlayersSection } from './playersSection';
import { createTeamsSection } from './teamsSection';
import { createSettingsSection } from './settingsSection';
import { state } from './state';
import { l10n } from '../../core/l10n';

export const showInfo = (goTo: (x: number, y: number) => void, armStart: (player: number) => void, openScripts: () => void): void => {
  const map = state.map;
  const open = new Set(
    Array.from(
      info.querySelectorAll('details[open] > summary'),
      (summary) => summary.textContent,
    ),
  );
  const scroll = info.scrollTop;
  const restoreFocus = captureFocus(info);

  info.replaceChildren();
  queueMicrotask(() => {
    info.querySelectorAll('details > summary').forEach((summary) => {
      if (open.has(summary.textContent)) {
        (summary.parentElement as HTMLDetailsElement).open = true;
      }
    });
    info.scrollTop = scroll;
    restoreFocus();
  });
  const world = map.worldInfo;
  const title = world.find((entry) => entry.key === 'mapName');

  info.append(element('h2', title ? String(title.value.value) : l10n.t('Map')));
  const facts = element('dl');
  const fact = (term: string, text: string) =>
    facts.append(element('dt', term), element('dd', text));

  if (state.heights && state.relief) {
    const heights = state.heights;

    fact(
      l10n.t('Size'),
      l10n.t('{0} × {1} cells, border {2}', heights.width, heights.height, heights.border),
    );
    fact(
      l10n.t('Playable'),
      heights.boundaries.map(([x, y]) => `${x} × ${y}`).join(', ') || '—',
    );
    fact(l10n.t('Heights'), l10n.t('{0} to {1}', state.relief.low, state.relief.high));
  }
  fact(l10n.t('Objects'), String(map.objects.filter((object) => !isWaypoint(object)).length));
  fact(l10n.t('Waypoints'), String(map.objects.filter(isWaypoint).length));
  fact(l10n.t('Start positions'), String(map.objects.filter(isStart).length));
  fact(l10n.t('Players'), String(map.sides.length));
  fact(
    l10n.t('Stored'),
    map.compression === 'ear' ? l10n.t('compressed (RefPack)') : 'uncompressed',
  );
  info.append(facts, createMapCheckSection(getMapCheckReport(), goTo));

  info.append(createSettingsSection());
  info.append(element('h3', l10n.t('World info')), createDictTable(world, 'world'));
  info.append(createPlayersSection({ armStart, goTo }));
  info.append(createEnvironmentSection(map.environment));
  if (map.allLights) {
    info.append(createLightingSection(map.allLights, map.lightingFacts));
  }
  if (map.allLights) {
    info.append(createLightEditor(map.allLights, state.readOnly, sendEdit));
  }
  info.append(createTeamsSection());
  const scriptCount = map.scripts.reduce((sum, list) => sum + countScripts(list), 0);

  if (scriptCount) {
    const line = element('p', l10n.t('{0} scripts · ', scriptCount), 'script-count-line');
    const open = element('button', l10n.t('Open'), 'script-link');

    open.type = 'button';
    open.title = l10n.t('Opens the Scripts tool (9)');
    open.onclick = openScripts;
    line.append(open);
    info.append(line);
  }
  const chunks = element('details');

  chunks.append(element('summary', l10n.t('Chunks ({0})', map.chunks.length)));
  const table = element('table', undefined, 'dict');

  for (const chunk of map.chunks) {
    const row = element('tr');

    row.append(
      element('td', chunk.name, 'key'),
      element('td', l10n.t('v{0} · {1} bytes', chunk.version, chunk.size.toLocaleString())),
    );
    table.append(row);
  }
  chunks.append(table);
  info.append(chunks);
  if (map.problems.length) {
    const problems = element('div', undefined, 'problems');

    map.problems.forEach((problem) => problems.append(element('p', problem)));
    info.append(problems);
  }
};
