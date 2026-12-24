import type { MapThingId } from './mapSelection';
import type { MapMode } from './modeText';

export interface MapActions {
  select(index: number | undefined): void;
  selectArea(index: number | undefined): void;
  setSelection(selection: Set<MapThingId>): void;
  setMode(mode: MapMode | undefined): void;
  flyTo(index: number): void;
  goTo(id: MapThingId): void;
  frameSelection(): void;
  goToPoint(x: number, y: number): void;
  previewWater(): void;
}
