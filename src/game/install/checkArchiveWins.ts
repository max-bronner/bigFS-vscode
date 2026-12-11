import { compareArchivePaths, compareLoadPositions } from './gameView';
import type { LoadPosition } from './gameView';

export type ArchiveWin = { wins: true } | { wins: false; suggestion?: string };

const MAX_MARKS = 8;

export const checkArchiveWins = (archive: LoadPosition & { archive: string }, winner: LoadPosition | undefined): ArchiveWin => {
  if (!winner || compareLoadPositions(archive, winner) <= 0) {
    return { wins: true };
  }
  if (winner.layer !== archive.layer || winner.archive === undefined) {
    return { wins: false };
  }

  const at = archive.archive.replace(/\\/g, '/').lastIndexOf('/');
  const folder = archive.archive.slice(0, at + 1);
  const name = archive.archive.slice(at + 1).replace(/^!+/, '');

  for (let marks = 1; marks <= MAX_MARKS; marks++) {
    const suggestion = `${'_'.repeat(marks)}${name}`;

    if (compareArchivePaths(`${folder}${suggestion}`, winner.archive) < 0) {
      return { wins: false, suggestion };
    }
  }
  return { wins: false };
};
