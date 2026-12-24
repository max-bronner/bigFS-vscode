import { resolveFxConstants } from "../../formats/w3d/resolveFxColours";
import type { FxConstants } from "../../formats/w3d/w3dMaterialTypes";
import { resolveVertexColour } from "../../formats/w3d/resolveVertexColour";
import type { SceneMesh } from "../../formats/w3d/w3dScene";
import type { SceneDraw } from "../../formats/w3d/w3dSceneDraws";
import { MAX_LISTED_MATERIALS } from "./listMaterialMappers";

export interface MaterialValueField {
  name: string;
  kind: "colour" | "number";
  values: number[];
}

export interface MaterialValues {
  container: string;
  mesh: string;
  table: "vertex" | "fx";
  material: number;
  fields: MaterialValueField[];
  draws: SceneDraw[];
}

export const FX_FIELDS: { key: keyof FxConstants; name: string; kind: "colour" | "number" }[] = [
  { key: "diffuse", name: "DiffuseColor", kind: "colour" },
  { key: "specular", name: "SpecularColor", kind: "colour" },
  { key: "specularExponent", name: "SpecularExponent", kind: "number" },
  { key: "bumpScale", name: "BumpScale", kind: "number" },
  { key: "ambient", name: "AmbientColor", kind: "colour" },
];

const VERTEX_FIELDS = ["diffuse", "ambient", "emissive", "opacity"] as const;

const listFxFields = (constants: FxConstants): MaterialValueField[] =>
  FX_FIELDS.flatMap(({ key, name, kind }) => {
    const value = constants[key];

    return value === undefined ? [] : [{ name, kind, values: typeof value === "number" ? [value] : [...value] }];
  });

const listVertexFields = ({ surface }: SceneDraw): MaterialValueField[] =>
  VERTEX_FIELDS.map((name) => ({
    name,
    kind: name === "opacity" ? "number" : "colour",
    values: name === "opacity" ? [surface.opacity] : [...surface[name]],
  }));

export const listMaterialValues = (meshes: readonly SceneMesh[]): MaterialValues[] => {
  const listed = new Map<string, MaterialValues>();

  for (const mesh of meshes) {
    for (const draw of mesh.draws ?? []) {
      const fx = draw.fxMaterial !== undefined && draw.fxConstants;
      const table = fx ? "fx" : "vertex";
      const material = fx ? draw.fxMaterial : draw.vertexMaterial;

      if (material === undefined) {
        continue;
      }
      const key = `${mesh.container}|${mesh.name}|${table}|${material}`;
      const found = listed.get(key);

      if (found) {
        found.draws.push(draw);
      } else {
        listed.set(key, {
          container: mesh.container,
          mesh: mesh.name,
          table,
          material,
          fields: fx ? listFxFields(fx) : listVertexFields(draw),
          draws: [draw],
        });
      }
    }
  }
  return [...listed.values()].filter((each) => each.fields.length).slice(0, MAX_LISTED_MATERIALS);
};

export const applyMaterialValue = (material: MaterialValues, field: MaterialValueField, values: number[]): void => {
  field.values = values;
  for (const draw of material.draws) {
    if (material.table === "fx") {
      const key = FX_FIELDS.find(({ name }) => name === field.name)?.key;
      const constants: FxConstants = { ...draw.fxConstants };

      if (key) {
        (constants as Record<string, unknown>)[key] = field.kind === "number" ? values[0] : values.slice(0, 3);
      }
      draw.fxConstants = constants;
      Object.assign(draw.surface, resolveFxConstants(constants));
      continue;
    }
    const { surface } = draw;

    if (field.name === "opacity") {
      surface.opacity = values[0];
    } else {
      surface[field.name as "ambient" | "diffuse" | "emissive"] = [values[0], values[1], values[2]];
    }
    if (surface.vertexColour) {
      surface.vertexColour = resolveVertexColour(surface.vertexColour.multipliesResult, surface);
    }
  }
};
