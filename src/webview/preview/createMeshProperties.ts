import { l10n } from '../../core/l10n';
import type { CollisionType } from '../../formats/w3d/w3dMeshProperties';
import type { SceneMesh } from '../../formats/w3d/w3dScene';
import { element } from '../shared/element';

export interface MeshPropertiesList {
  list: HTMLElement;
  show(meshes: readonly SceneMesh[]): number;
}

export const describeCollisionType = (type: CollisionType): string => {
  switch (type) {
    case 'physical':
      return l10n.t('physical');
    case 'projectile':
      return l10n.t('projectile');
    case 'vis':
      return l10n.t('vis');
    case 'camera':
      return l10n.t('camera');
    case 'vehicle':
      return l10n.t('vehicle');
  }
};

export const createMeshProperties = (): MeshPropertiesList => {
  const list = element('div', undefined, 'materials');

  return {
    list,
    show: (meshes) => {
      const carrying = meshes.filter((mesh) => mesh.collisionTypes?.length || mesh.userText?.length);

      list.replaceChildren(
        ...carrying.map((mesh) => {
          const row = element('details', undefined, 'material');
          const box = element('div', undefined, 'mapper-stage');

          if (mesh.collisionTypes?.length) {
            box.append(
              element(
                'div',
                l10n.t('Collision: {0}', mesh.collisionTypes.map(describeCollisionType).join(', ')),
                'mesh-collision',
              ),
            );
          }
          for (const { key, value } of mesh.userText ?? []) {
            box.append(element('div', key ? `${key} = ${value}` : value, 'mesh-user-text'));
          }
          row.append(element('summary', mesh.name), box);
          return row;
        }),
      );
      return carrying.length;
    },
  };
};
