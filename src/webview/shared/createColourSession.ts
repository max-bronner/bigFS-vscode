import { isSameColour } from '../../core/rgbaColour';
import type { RgbaColour } from '../../core/rgbaColour';

export interface ColourSession {
  commit(colour: RgbaColour, isClosing: boolean): RgbaColour | undefined;
  cancel(): { restored: RgbaColour; change?: RgbaColour };
}


export const createColourSession = (opening: RgbaColour, shouldCommitOnClose: boolean): ColourSession => {
  let committed = { ...opening };

  return {
    commit(colour, isClosing) {
      if ((shouldCommitOnClose && !isClosing) || isSameColour(colour, committed)) {
        return undefined;
      }
      committed = { ...colour };
      return { ...colour };
    },
    cancel() {
      const change = isSameColour(committed, opening) ? undefined : { ...opening };

      committed = { ...opening };
      return { restored: { ...opening }, change };
    },
  };
};
