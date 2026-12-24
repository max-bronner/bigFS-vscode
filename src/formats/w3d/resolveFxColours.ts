import type { Rgb, W3dFxMaterial } from "./w3dMaterialChunks";
import { DEFAULT_SURFACE } from "./w3dMaterialTypes";
import type { FxConstants } from "./w3dMaterialTypes";

export const readFxBool = (material: W3dFxMaterial | undefined, name: string) =>
  material?.properties.get(name) === true;

export const readFxColour = ({ properties }: W3dFxMaterial, name: string): Rgb | undefined => {
  const value = properties.get(name);

  return Array.isArray(value) && value.length >= 3 ? [value[0], value[1], value[2]] : undefined;
};

export const readFxNumber = ({ properties }: W3dFxMaterial, name: string): number | undefined => {
  const value = properties.get(name);

  return typeof value === "number" ? value : undefined;
};

export const readFxText = ({ properties }: W3dFxMaterial, name: string): string | undefined => {
  const value = properties.get(name);

  return typeof value === "string" ? value : undefined;
};

export const readFxDiffuseTexture = (material: W3dFxMaterial): string | undefined =>
  readFxText(material, "diffusetexture") ?? readFxText(material, "texture_0");

export const FX_DEFAULT_AMBIENT = 0.4;

export const readFxConstants = (material: W3dFxMaterial): FxConstants => ({
  diffuse: readFxColour(material, "diffusecolor"),
  specular: readFxColour(material, "specularcolor"),
  specularExponent: readFxNumber(material, "specularexponent"),
  bumpScale: readFxNumber(material, "bumpscale"),
  ambient: readFxColour(material, "ambientcolor"),
});

export const resolveFxConstants = (constants: FxConstants) => ({
  diffuse: constants.diffuse ?? DEFAULT_SURFACE.diffuse,
  specular: constants.specular ?? DEFAULT_SURFACE.specular,
  shininess: constants.specularExponent ?? DEFAULT_SURFACE.shininess,
  bumpScale: constants.bumpScale ?? DEFAULT_SURFACE.bumpScale,
  ...(constants.ambient && {
    ambient: constants.ambient.map((channel) => channel / FX_DEFAULT_AMBIENT) as Rgb,
  }),
});

export const resolveFxColours = (material: W3dFxMaterial) =>
  resolveFxConstants(readFxConstants(material));
