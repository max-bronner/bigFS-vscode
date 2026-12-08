import { BATCH_LIMIT } from '../../formats/particles/particleSimulation';
import { drawStats } from './graphics';
import { $, state, world } from './page';
import { l10n } from '../../core/l10n';

const panel = $('stats');

const totals = {
  frames: 0,
  sum: 0,
  peak: 0,
  peakFrame: 0,
  peakSystems: 0,
  peakFill: 0,
  perName: new Map<string, { live: number; peak: number }>(),
};

export const resetStats = (): void => {
  totals.frames = 0;
  totals.sum = 0;
  totals.peak = 0;
  totals.peakFrame = 0;
  totals.peakSystems = 0;
  totals.peakFill = 0;
  totals.perName.clear();
};

export const sampleStats = (): void => {
  const live = world.liveParticles;

  totals.frames++;
  totals.sum += live;
  if (live > totals.peak) {
    totals.peak = live;
    totals.peakFrame = world.frame;
  }
  totals.peakSystems = Math.max(totals.peakSystems, world.systems.length);
  totals.peakFill = Math.max(totals.peakFill, drawStats.fill);
  for (const entry of totals.perName.values()) {
    entry.live = 0;
  }
  for (const system of world.systems) {
    const entry = totals.perName.get(system.name) ?? { live: 0, peak: 0 };

    entry.live += system.particles.length;
    entry.peak = Math.max(entry.peak, system.particles.length);
    totals.perName.set(system.name, entry);
  }
};

const cell = (text: string, className = '') => {
  const element = document.createElement('td');

  element.textContent = text;
  element.className = className;
  return element;
};

const countSystems = (count: number) => (count === 1 ? l10n.t('1 system') : l10n.t('{0} systems', count));

let lastShown = 0;

export const showStats = (now: number): void => {
  if (now - lastShown < 250 || !state.scene) {
    return;
  }
  lastShown = now;

  const average = totals.frames ? totals.sum / totals.frames : 0;
  const lines = [
    l10n.t('now {0} particles in {1} · {2} drawn · fill ×{3}', world.liveParticles, countSystems(world.systems.length), drawStats.drawn, drawStats.fill.toFixed(1)),
    l10n.t('peak {0} at frame {1} · {2} · fill ×{3}', totals.peak, totals.peakFrame, countSystems(totals.peakSystems), totals.peakFill.toFixed(1)),
    l10n.t('average {0} over {1} frames', average.toFixed(0), totals.frames),
  ];
  const summary = document.createElement('div');

  summary.textContent = lines.join('\n');
  summary.className = 'stats-lines';

  const budgets = document.createElement('div');

  budgets.className = 'row';
  if (state.scene.budgets.length) {
    budgets.append(
      l10n.t('Peak against MaxParticleCount:'),
      ...state.scene.budgets.map(({ lod, max }) => {
        const tag = document.createElement('span');
        const over = totals.peak > max;

        tag.className = over ? 'over' : 'within';
        tag.textContent = `${lod} ${max} ${over ? '✗' : '✓'}`;
        tag.title = over
          ? l10n.t('At {0} the game keeps {1} particles; this effect peaks at {2}', lod, max, totals.peak)
          : l10n.t('Within {0}\'s {1}', lod, max);
        return tag;
      }),
    );
  } else {
    budgets.append(
      l10n.t('No StaticGameLOD with MaxParticleCount is indexed to compare against'),
    );
    budgets.classList.add('muted');
  }

  const table = document.createElement('table');

  table.className = 'stats-table';
  for (const [name, { live, peak }] of [...totals.perName].sort(
    (a, b) => b[1].peak - a[1].peak,
  )) {
    const row = table.insertRow();

    row.append(
      cell(name),
      cell(String(live)),
      cell(
        String(peak) + (peak > BATCH_LIMIT ? l10n.t(' ({0} drawn)', BATCH_LIMIT) : ''),
        peak > BATCH_LIMIT ? 'over' : '',
      ),
    );
  }
  if (totals.perName.size) {
    const head = table.createTHead().insertRow();

    head.append(cell('system'), cell('live'), cell(l10n.t('peak in one')));
  }
  panel.replaceChildren(summary, budgets, table);
};
