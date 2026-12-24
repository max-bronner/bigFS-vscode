import type { RgbaImage } from '../../formats/texture/textureTools';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import type { ForeignClip } from '../../formats/w3d/w3dModelFinder';
import type { SceneSkeleton } from '../../formats/w3d/w3dScene';
import type { RelatedModel } from '../../game/objects/findRelatedModels';
import type { TextureVariant } from '../../game/objects/objectAppearance';
import { element } from '../shared/element';
import { createViewer } from '../shared/viewer/createViewer';
import type { ClipChoice } from '../shared/viewer/createClipPicker';
import { chooseRelatedStep } from './chooseRelatedStep';
import { createRelatedPicker } from './createRelatedPicker';
import { createTexturePicker } from './createTexturePicker';
import { createTextureList } from './createTextureList';
import { createMaterialList } from './createMaterialList';
import { createMaterialValues } from './createMaterialValues';
import { createMeshProperties } from './createMeshProperties';
import { createEmitterLayer } from './createEmitterLayer';
import { createDetailPicker } from '../shared/viewer/createDetailPicker';
import type { DetailLevel } from '../../game/objects/detailModels';
import { listFileClips } from './listFileClips';
import { listFileUses } from './listFileUses';
import type { PreviewSettings } from '../shared/createPreviewSettings';
import { MODEL_PAGE_SECTION, MODEL_PAGE_SETTINGS } from './previewPageSettings';
import { listMapperArguments } from '../../formats/w3d/writeUvMapper';
import type { FileUse, FromPreviewPage, ModelMessage, TextureSource } from './protocol';
import { createActionMenu } from '../shared/createActionMenu';
import { l10n } from '../../core/l10n';

const OWN = '#own';
const PARTS_HINT =
  l10n.t('A .w3d alone knows only its own HIDDEN flags. The game hides more from the object\'s INI and scripts: use ▶ Preview object under Used in to see those.');
const OBJECT_DEFINITION = /^(Object|ChildObject|ObjectReskin)\s/i;

type SectionKey = 'uses' | 'related' | 'textures' | 'drawnTextures' | 'materials' | 'meshProperties';

const setSectionTitle = (section: HTMLDetailsElement, title: string) => {
  section.querySelector('summary')!.textContent = title;
};

export interface ModelPage {
  show(message: ModelMessage): void;
  setAnimations(own: string[], foreign: ForeignClip[]): void;
  play(message: {
    file: string;
    animation: W3dAnimation;
    skeleton?: SceneSkeleton;
  }): void;
  showNotice(text: string): void;
  showModelError(text: string): void;
  setUses(uses: readonly FileUse[]): void;
  setRelated(openedFile: string, files: RelatedModel[], textures: TextureVariant[]): void;
  overrideTexture(stem: string, image: RgbaImage | undefined): void;
  replaceTexture(stem: string, image: SceneTexture): void;
  setTextureSources(sources: readonly TextureSource[]): void;
}

export const createModelPage = (
  main: HTMLElement,
  settings: PreviewSettings,
  post: (
    message: Extract<
      FromPreviewPage,
      { kind: 'animation' | 'reveal' | 'previewObject' | 'showModel' | 'editModel' | 'editMapper' | 'editMaterialValue' | 'openTexture' | 'textureAction' }
    >,
  ) => void,
): ModelPage => {
  const usedIn = element('div', l10n.t('Looking for the INI lines that name this file…'), 'uses');
  const pageSettings = settings.section(MODEL_PAGE_SECTION, MODEL_PAGE_SETTINGS);
  let thisFile: ClipChoice[] = [];
  let message: ModelMessage | undefined;
  let openedFile = '';
  let pendingClip: { model?: string; file: string } | undefined;
  let wantedClip: string | undefined;

  const requestModel = (file: string | undefined) => {
    viewer.showStatus(l10n.t('Loading {0}…', file ?? openedFile));
    post({ kind: 'showModel', file });
  };
  const requestClip = (file: string) => {
    viewer.showStatus(l10n.t('Loading {0}…', file));
    wantedClip = file;
    post({ kind: 'animation', file });
  };
  const pickRelated = (entry: RelatedModel | undefined) => {
    if (!entry) {
      pendingClip = undefined;
      requestModel(undefined);
      return;
    }

    const step = chooseRelatedStep(entry, {
      file:
        message?.relatedFile ?? message?.shownOn?.toLowerCase() ?? openedFile,
      openedFile,
      hierarchy: message?.hierarchy ?? message?.skeleton?.name,
    });

    pendingClip = undefined;
    if (step.kind === 'show') {
      requestModel(step.file);
    } else if (step.kind === 'play') {
      requestClip(step.file);
    } else {
      pendingClip = { model: step.model, file: step.file };
      requestModel(step.model);
    }
  };
  const related = createRelatedPicker(pickRelated);
  const texturePicker = createTexturePicker({
    onPick: (textures) => {
      viewer.showStatus(l10n.t('Loading textures…'));
      post({ kind: 'showModel', file: message?.relatedFile, textures });
    },
    onListed: (count) => {
      texturesSection.hidden = !count;
      setSectionTitle(texturesSection, l10n.t('Texture sets ({0})', count + 1));
    },
  });
  const textureList = createTextureList({
    onOpen: (texture) => post({ kind: 'openTexture', texture }),
    onAction: (texture, action) =>
      post({ kind: 'textureAction', texture, action, file: message?.relatedFile ?? message?.shownOn }),
  });
  const materialList = createMaterialList({
    onPreview: () => viewer.refreshMaterials(),
    onCommit: (material, stage, mapper) =>
      post({
        kind: 'editMapper',
        container: material.container,
        mesh: material.mesh,
        material: material.material,
        stage,
        type: mapper.type,
        values: Object.fromEntries(
          listMapperArguments(mapper.type).map(([, field]) => [field, mapper[field] as number]),
        ),
      }),
  });
  const materialValues = createMaterialValues({
    onPreview: () => viewer.refreshMaterials(),
    onCommit: (material, field) =>
      post({
        kind: 'editMaterialValue',
        container: material.container,
        mesh: material.mesh,
        table: material.table,
        material: material.material,
        name: field.name,
        values: field.values,
      }),
  });
  const meshProperties = createMeshProperties();
  const showMaterialRows = (meshes: ModelMessage['meshes']): number => {
    materialList.show(meshes);
    materialValues.show(meshes);
    for (const valueRow of [...materialValues.list.querySelectorAll<HTMLDetailsElement>(':scope > details')]) {
      const motionRow = materialList.list.querySelector<HTMLDetailsElement>(`:scope > details[data-material="${valueRow.dataset.material}"]`);

      if (motionRow) {
        motionRow.querySelector('summary')!.after(...[...valueRow.children].slice(1));
      } else {
        materialList.list.append(valueRow);
      }
    }
    materialValues.list.replaceChildren();
    return materialList.list.childElementCount;
  };
  const listMaterials = (shown: ModelMessage) => {
    const isOwn = !shown.relatedFile && !shown.shownOn;
    const count = isOwn ? showMaterialRows(shown.meshes) : 0;

    materialsSection.hidden = !count;
    setSectionTitle(materialsSection, l10n.t('Materials ({0})', count));

    const propertyCount = meshProperties.show(shown.meshes);

    meshPropertiesSection.hidden = !propertyCount;
    setSectionTitle(meshPropertiesSection, l10n.t('Mesh properties ({0})', propertyCount));
  };
  const listDrawnTextures = (shown: ModelMessage) => {
    const textures = shown.drawnTextures ?? [];

    textureList.show(textures, shown.textures);
    texturesListSection.hidden = !textures.length;
    setSectionTitle(texturesListSection, l10n.t('Textures ({0})', textures.length));
  };
  let detailSwitch: { file?: string } | undefined;
  const detailPicker = createDetailPicker((level) => {
    const file = message?.detail?.files[level];

    pageSettings.set('detail', level);
    if (file) {
      const shown = file === openedFile.toLowerCase() ? undefined : file;

      detailSwitch = { file: shown };
      requestModel(shown);
    }
  });
  const listTextures = () => {
    if (message) {
      texturePicker.showModel(
        (message.relatedFile ?? message.shownOn ?? openedFile).toLowerCase(),
        message.textureNames ?? [],
      );
    }
  };

  const pickClip = (id: string) => {
    if (id === OWN && message?.animation) {
      wantedClip = undefined;
      viewer.playClip({
        id,
        animation: message.animation,
        skeleton: message.animationSkeleton,
      });
    } else {
      wantedClip = id;
      post({ kind: 'animation', file: id });
    }
  };

  document.body.classList.add('model-page');

  const viewer = createViewer(main, {
    onPickClip: pickClip,
    partsHint: PARTS_HINT,
    settings,
  });

  const emitterLayer = createEmitterLayer(viewer);
  const addSection = (key: SectionKey, title: string, content: Node[]) => {
    const section = viewer.addSection(
      title,
      content,
      !pageSettings.values.foldedSections.includes(key),
    );

    section.ontoggle = () => {
      const folded = new Set(pageSettings.values.foldedSections);

      if (section.open) {
        folded.delete(key);
      } else {
        folded.add(key);
      }
      if (folded.size !== pageSettings.values.foldedSections.length) {
        pageSettings.set('foldedSections', [...folded]);
      }
    };
    return section;
  };
  const usesSection = addSection('uses', l10n.t('Used in'), [usedIn]);
  const relatedSection = addSection('related', l10n.t('Related files'), [related.list]);
  const texturesSection = addSection('textures', l10n.t('Texture sets'), [texturePicker.list]);
  const texturesListSection = addSection('drawnTextures', l10n.t('Textures'), [textureList.list]);

  const materialsSection = addSection('materials', l10n.t('Materials'), [materialList.list]);

  const meshPropertiesSection = addSection('meshProperties', l10n.t('Mesh properties'), [meshProperties.list]);

  meshPropertiesSection.hidden = true;
  materialsSection.hidden = true;
  relatedSection.hidden = true;
  texturesSection.hidden = true;
  texturesListSection.hidden = true;
  viewer.side.prepend(usesSection, relatedSection, texturesSection, texturesListSection, materialsSection, meshPropertiesSection);
  viewer.viewBar.prepend(detailPicker.select);

  const editMenu = createActionMenu(l10n.t('Edit'), l10n.t('Edit this model or one of its textures in another program'), () => [
    {
      label: l10n.t('Model…'),
      title: l10n.t('Edit this model, its skeleton, clips and textures in Blender or another 3D program; each save there comes back as an unsaved edit here, written into a mod you pick with Ctrl+S'),
      onSelect: () => post({ kind: 'editModel' }),
    },
    {
      label: l10n.t('Texture…'),
      title: l10n.t('Pick one of this model\'s textures to edit in an image program, build or edit its normal map, or upscale; the model shows each saved change'),
      onSelect: () => requestAnimationFrame(() => textureList.openPicker(editMenu.button)),
    },
  ]);

  viewer.bar.append(editMenu.element);

  return {
    show: (next) => {
      if (next.isRetextured) {
        if (next.relatedFile !== message?.relatedFile) {
          return;
        }
        viewer.setModel(next, true);
        listDrawnTextures(next);
        viewer.showStatus(
          next.missing.length ? l10n.t('Not found: {0}', next.missing.join(', ')) : '',
        );
        return;
      }

      const isFirst = !message;
      const keepsClip = !!detailSwitch && detailSwitch.file === next.relatedFile;

      detailSwitch = undefined;
      message = next;
      detailPicker.show(
        Object.keys(next.detail?.files ?? {}) as DetailLevel[],
        next.detail?.level ?? 'high',
      );
      viewer.setModel(next, true);
      emitterLayer.show(next);
      related.show(next.relatedFile);
      listTextures();
      listDrawnTextures(next);
      listMaterials(next);
      thisFile =
        next.animation && next.skeleton
          ? [{ id: OWN, label: l10n.t('{0} (this file)', next.animation.name) }]
          : [];
      if (keepsClip) {
        viewer.showStatus('');
        return;
      }
      const keptDetail = pageSettings.values.detail;
      const keptFile =
        isFirst && keptDetail !== 'high' && next.detail?.level === 'high'
          ? next.detail.files[keptDetail]
          : undefined;

      if (keptFile) {
        detailSwitch = { file: keptFile };
        requestModel(detailSwitch.file);
      }
      if (!isFirst) {
        wantedClip = undefined;
        viewer.clearClip();
      }
      if (thisFile.length || !isFirst) {
        viewer.setClips({ own: thisFile });
      }
      if (pendingClip && pendingClip.model === next.relatedFile) {
        requestClip(pendingClip.file);
        pendingClip = undefined;
      } else if (thisFile.length) {
        pickClip(OWN);
      } else if (!isFirst) {
        viewer.showStatus('');
      }
    },
    setAnimations: (own, foreign) =>
      viewer.setClips(listFileClips(thisFile, own, foreign)),
    play: ({ file, animation, skeleton }) => {
      if (message?.skeleton && file === wantedClip) {
        viewer.playClip({ id: file, animation, skeleton });
      }
    },
    showNotice: viewer.showStatus,
    overrideTexture: (stem, image) => {
      viewer.overrideTexture(stem, image);
      textureList.overrideImage(stem, image);
    },
    replaceTexture: (stem, image) => {
      viewer.replaceTexture(stem, image);
      textureList.replaceImage(stem, image);
    },
    setTextureSources: (sources) => textureList.setSources(sources),
    showModelError: (text) => {
      pendingClip = undefined;
      detailSwitch = undefined;
      related.show(message?.relatedFile);
      viewer.showStatus(text);
    },
    setRelated: (opened, files, textures) => {
      openedFile = opened;
      texturePicker.setList(textures);
      listTextures();
      related.setList(opened, files);
      related.show(message?.relatedFile);
      relatedSection.hidden = !files.length;
      setSectionTitle(relatedSection, l10n.t('Related files ({0})', files.length));
    },
    setUses: (uses) => {
      setSectionTitle(usesSection, uses.length ? l10n.t('Used in ({0})', uses.length) : l10n.t('Used in'));
      usedIn.replaceChildren(
        ...listFileUses(
          uses,
          (use) => post({ kind: 'reveal', uri: use.uri, line: use.line }),
          (use) => {
            if (!use.owner || !OBJECT_DEFINITION.test(use.owner)) {
              return [];
            }

            const preview = element('button', l10n.t('▶ Preview object'));

            preview.title = l10n.t('Open the object preview on this line: the model as the game draws the object');
            preview.onclick = () => post({ kind: 'previewObject', uri: use.uri, line: use.line });
            return [' ', preview];
          },
        ),
      );
    },
  };
};
