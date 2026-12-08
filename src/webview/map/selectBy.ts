import { labelReplaceTemplate } from './editLabels';
import { isInsidePolygon } from '../../formats/map/mapGround';
import type { ObjectView, TriggerAreaView } from './protocol';
import { buildTemplateSwap, isRoadPoint } from './selectionEdits';
import type { LabelledEdits } from './selectionEdits';

export const listSimilar = (
  objects: readonly ObjectView[],
  selected: readonly number[],
  isPickable: (index: number) => boolean,
): number[] => {
  const templates = new Set(selected.flatMap((index) => (objects[index] ? [objects[index].template.toLowerCase()] : [])));

  return objects
    .filter((object) => templates.has(object.template.toLowerCase()) && !isRoadPoint(object) && isPickable(object.index))
    .map((object) => object.index);
};

export const listInAreas = (
  objects: readonly ObjectView[],
  areas: readonly TriggerAreaView[],
  areaIndexes: readonly number[],
  isPickable: (index: number) => boolean,
): number[] => {
  const polygons = areaIndexes.flatMap((index) =>
    areas[index] && areas[index].points.length > 2 ? [{ xs: areas[index].points.map(([x]) => x), ys: areas[index].points.map(([, y]) => y) }] : [],
  );

  return objects
    .filter(
      (object) =>
        !isRoadPoint(object) && isPickable(object.index) && polygons.some(({ xs, ys }) => isInsidePolygon(xs, ys, object.x, object.y)),
    )
    .map((object) => object.index);
};

export const listOfTemplate = (objects: readonly ObjectView[], template: string): number[] => {
  const name = template.trim().toLowerCase();

  return name ? objects.filter((object) => object.template.toLowerCase() === name && !isRoadPoint(object)).map((object) => object.index) : [];
};

export const buildTemplateReplace = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  from: string,
  to: string,
): LabelledEdits => {
  const matching = new Set(listOfTemplate(objects, from));
  const swap = buildTemplateSwap(
    objects,
    indexes.filter((index) => matching.has(index)),
    to,
  );

  return { edits: swap.edits, label: labelReplaceTemplate(from.trim(), to.trim(), swap.edits.length) };
};
