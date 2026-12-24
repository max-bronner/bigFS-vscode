import { PARTICLE_MODULE_SLOTS } from './particleModuleSlots';

export interface BlockPlace {
  slot: string;
  kind?: string;
  field: string;
}

const VOLUME_TYPE_KINDS: Readonly<Record<string, string>> = {
  POINT: 'PointEmissionVolume',
  LINE: 'LineEmissionVolume',
  BOX: 'BoxEmissionVolume',
  SPHERE: 'SphereEmissionVolume',
  CYLINDER: 'CylinderEmissionVolume',
};

const FLAT_FIELD_RENAMES: Readonly<Record<string, BlockPlace>> = {
  VelOrthoX: { slot: 'EmissionVelocity', kind: 'OrthoEmissionVelocity', field: 'X' },
  VelOrthoY: { slot: 'EmissionVelocity', kind: 'OrthoEmissionVelocity', field: 'Y' },
  VelOrthoZ: { slot: 'EmissionVelocity', kind: 'OrthoEmissionVelocity', field: 'Z' },
  VelSpherical: { slot: 'EmissionVelocity', kind: 'SphericalEmissionVelocity', field: 'Speed' },
  VelHemispherical: { slot: 'EmissionVelocity', kind: 'HemisphericalEmissionVelocity', field: 'Speed' },
  VelOutward: { slot: 'EmissionVelocity', kind: 'OutwardEmissionVelocity', field: 'Speed' },
  VelOutwardOther: { slot: 'EmissionVelocity', kind: 'OutwardEmissionVelocity', field: 'OtherSpeed' },
  VelCylindricalRadial: { slot: 'EmissionVelocity', kind: 'CylindricalEmissionVelocity', field: 'Radial' },
  VelCylindricalNormal: { slot: 'EmissionVelocity', kind: 'CylindricalEmissionVelocity', field: 'Normal' },
  VolLineStart: { slot: 'EmissionVolume', kind: 'LineEmissionVolume', field: 'StartPoint' },
  VolLineEnd: { slot: 'EmissionVolume', kind: 'LineEmissionVolume', field: 'EndPoint' },
  VolBoxHalfSize: { slot: 'EmissionVolume', kind: 'BoxEmissionVolume', field: 'HalfSize' },
  VolSphereRadius: { slot: 'EmissionVolume', kind: 'SphereEmissionVolume', field: 'Radius' },
  VolCylinderRadius: { slot: 'EmissionVolume', kind: 'CylinderEmissionVolume', field: 'Radius' },
  VolCylinderLength: { slot: 'EmissionVolume', kind: 'CylinderEmissionVolume', field: 'Length' },
};

const findRename = (name: string): BlockPlace | undefined =>
  Object.entries(FLAT_FIELD_RENAMES).find(
    ([flat]) => flat.toLowerCase() === name.toLowerCase(),
  )?.[1];

export const findFlatFieldPlace = (
  name: string,
  volumeType = 'POINT',
): BlockPlace | undefined => {
  const renamed = findRename(name);

  if (renamed) {
    return renamed;
  }
  if (name.toLowerCase() === 'ishollow') {
    const kind = VOLUME_TYPE_KINDS[volumeType.toUpperCase()];

    return kind ? { slot: 'EmissionVolume', kind, field: 'IsHollow' } : undefined;
  }
  for (const { slot, kinds } of PARTICLE_MODULE_SLOTS) {
    if (/^(emissionvolume|emissionvelocity|emitter)$/i.test(slot)) {
      continue;
    }
    for (const kind of kinds) {
      const field = kind.fields.find(
        (each) => each.name.toLowerCase() === name.toLowerCase(),
      );

      if (field) {
        return { slot, ...(kind.name ? { kind: kind.name } : {}), field: field.name };
      }
    }
  }
  return undefined;
};
