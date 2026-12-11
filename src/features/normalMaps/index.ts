import path from 'path';
import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';
import { parseW3dTool } from '../../formats/w3d/w3dTools';
import { listNormalMapMaterials } from '../../game/normalMaps/listNormalMapMaterials';
import type { NormalMapMaterial } from '../../game/normalMaps/listNormalMapMaterials';
import { registerCommand } from '../../platform/commands';
import { toUri } from '../../services/archives/commandTarget';
import type { Services } from '../../services/createServices';
import { openNormalMapEditor } from './openNormalMapEditor';

const findActiveUri = (): vscode.Uri | undefined => {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;

  return input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText ? input.uri : undefined;
};

interface MaterialItem extends vscode.QuickPickItem {
  material: NormalMapMaterial;
  mode: 'create' | 'edit';
}

const listMaterialItems = async (services: Services, model: vscode.Uri, materials: readonly NormalMapMaterial[]): Promise<MaterialItem[]> => {
  const items: MaterialItem[] = [];

  for (const material of materials) {
    const meshes = material.meshes.join(', ');
    const stem = material.normalMap?.replace(/\.[^.]*$/, '');
    const isHeld =
      !!stem && (!!(await services.locator.findUri(`${stem}.dds`, model)) || !!(await services.locator.findUri(`${stem}.tga`, model)));

    if (material.normalMap && isHeld) {
      items.push({
        label: vscode.l10n.t('$(edit) Edit {0}', material.normalMap),
        description: vscode.l10n.t('normal map of {0}', material.diffuse),
        detail: meshes,
        material,
        mode: 'edit',
      });
    }
    items.push({
      label: vscode.l10n.t('$(sparkle) Create from {0}', material.diffuse),
      description: material.normalMap
        ? vscode.l10n.t('saved as {0}', material.normalMap)
        : vscode.l10n.t('not normal-mapped: a texture alone changes nothing'),
      detail: meshes,
      material,
      mode: 'create',
    });
  }
  return items;
};

const pickTextureNormalMap = async (context: vscode.ExtensionContext, services: Services, texture: vscode.Uri, model?: vscode.Uri): Promise<void> => {
  const create = vscode.l10n.t('$(sparkle) Create a normal map from this texture');
  const edit = vscode.l10n.t('$(edit) Edit this texture as a normal map');
  const picked = await vscode.window.showQuickPick([create, edit], { title: vscode.l10n.t('Normal Map') });

  if (picked) {
    await openNormalMapEditor(context, services, { uri: texture, mode: picked === create ? 'create' : 'edit', model });
  }
};

const pickModelNormalMap = async (
  context: vscode.ExtensionContext,
  services: Services,
  model: vscode.Uri,
  texture?: vscode.Uri | string,
): Promise<void> => {
  const read = await vscode.workspace.fs.readFile(model);
  const file = await services.tools.use(parseW3dTool)(isEarWrapped(read) ? decompressEar(read) : read);
  const textureStem = texture && getTextureStem(typeof texture === 'string' ? texture : texture.path);
  const all = listNormalMapMaterials(file.meshes);
  const drawing = all.filter((material) =>
    [material.diffuse, material.normalMap].some((name) => name && getTextureStem(name) === textureStem),
  );

  if (texture instanceof vscode.Uri && !drawing.length) {
    await pickTextureNormalMap(context, services, texture, model);
    return;
  }
  const materials = drawing.length ? drawing : all;

  if (!materials.length) {
    void vscode.window.showInformationMessage(vscode.l10n.t('{0} has no textured material to make a normal map for.', path.posix.basename(model.path)));
    return;
  }
  const picked = await vscode.window.showQuickPick(await listMaterialItems(services, model, materials), {
    title: vscode.l10n.t('Normal map of {0}', path.posix.basename(model.path)),
    placeHolder: vscode.l10n.t('The material whose normal map is edited, or built from its diffuse'),
    matchOnDescription: true,
    matchOnDetail: true,
  });

  if (!picked) {
    return;
  }
  const { diffuse, normalMap } = picked.material;
  const opened = picked.mode === 'edit' ? normalMap! : diffuse;
  const stem = opened.replace(/\.[^.]*$/, '');
  const uri =
    (await services.locator.findUri(`${stem}.dds`, model)) ??
    (await services.locator.findUri(`${stem}.tga`, model)) ??
    (await services.locator.findUri(opened, model));

  if (!uri) {
    void vscode.window.showErrorMessage(vscode.l10n.t('{0} is not in any archive or folder', opened));
    return;
  }
  await openNormalMapEditor(context, services, { uri, mode: picked.mode, material: { normalMap, diffuse }, model });
};

const openOnTexture = async (context: vscode.ExtensionContext, services: Services, target: unknown, mode: 'create' | 'edit') => {
  const uri = toUri(target) ?? findActiveUri();

  if (!uri) {
    void vscode.window.showInformationMessage(vscode.l10n.t('Run this on a TGA or DDS texture'));
    return;
  }
  await openNormalMapEditor(context, services, { uri, mode });
};

export const registerNormalMaps = (context: vscode.ExtensionContext, services: Services): void => {
  context.subscriptions.push(
    registerCommand('bigfs.createNormalMap', (target?: unknown) => openOnTexture(context, services, target, 'create')),
    registerCommand('bigfs.editNormalMap', (target?: unknown) => openOnTexture(context, services, target, 'edit')),
    registerCommand('bigfs.textureNormalMap', (texture?: vscode.Uri) => texture && pickTextureNormalMap(context, services, texture)),
    registerCommand('bigfs.modelNormalMap', async (model?: vscode.Uri, texture?: vscode.Uri | string) => {
      if (!model) {
        return;
      }
      try {
        await pickModelNormalMap(context, services, model, texture);
      } catch (error) {
        void vscode.window.showErrorMessage(vscode.l10n.t('{0} cannot be read: {1}', path.posix.basename(model.path), describeError(error)));
      }
    }),
  );
};
