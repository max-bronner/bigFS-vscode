import type { W3dModelComparison } from './compareW3dModels';
import { l10n } from '../../core/l10n';

export const describeW3dComparison = (comparison: W3dModelComparison): string => {
  if (comparison.isIdentical) {
    return l10n.t('The models are identical.');
  }
  const sections: [string, string[]][] = [
    [
      l10n.t('Objects'),
      comparison.objects.map(
        ({ kind, name, change, chunks }) => `${kind} ${name} ${change}${chunks.length ? `: ${chunks.join(', ')}` : ''}`,
      ),
    ],
    [
      l10n.t('Pivots'),
      comparison.pivots.map(({ name, change, renamedTo, details }) =>
        change === 'renamed' ? l10n.t('{0} renamed to {1}', name, renamedTo) : `${name} ${change}${details.length ? `: ${details.join(', ')}` : ''}`,
      ),
    ],
    [
      l10n.t('HLOD sub-objects'),
      comparison.subObjects.map(({ name, array, change, boneBefore, boneAfter }) =>
        change === 'changed'
          ? l10n.t('{0} ({1}) moved from bone {2} to {3}', name, array, boneBefore, boneAfter)
          : `${name} (${array}) ${change}`,
      ),
    ],
    [
      l10n.t('Chunks lost'),
      comparison.lostChunks.map(
        ({ chunk, isKnown, before, after, owners }) =>
          l10n.t('{0}{1} {2} -> {3}{4}', chunk, isKnown ? '' : l10n.t(' (unknown)'), before, after, owners.length ? l10n.t(' in {0}', owners.join(', ')) : ''),
      ),
    ],
    [l10n.t('Mesh flags'), comparison.meshFlags.map(({ mesh, flag, after }) => `${mesh}: ${flag} ${after ? 'set' : 'cleared'}`)],
    [l10n.t('Geometry types'), comparison.geometryTypes.map(({ mesh, before, after }) => `${mesh}: ${before} -> ${after}`)],
    [l10n.t('Materials'), comparison.materials.map(({ mesh, detail }) => `${mesh}: ${detail}`)],
    [
      l10n.t('Animation codecs'),
      comparison.codecs.map(({ animation, before, after }) => `${animation}: ${before} -> ${after}`),
    ],
    [
      l10n.t('Names that fill their field'),
      comparison.longNames.map(
        ({ owner, name, fieldLength }) => l10n.t('{0} {1}: {2} characters with no end, likely cut', owner, name, fieldLength),
      ),
    ],
    [
      l10n.t('Names referred to and now missing'),
      comparison.missingReferences.map(({ name, was }) => l10n.t('{0} (was a {1})', name, was)),
    ],
  ];
  const lines = sections.flatMap(([heading, findings]) =>
    findings.length ? [`${heading}:`, ...findings.map((finding) => `  ${finding}`)] : [],
  );

  return lines.length ? lines.join('\n') : l10n.t('The models hold the same objects in another order.');
};
