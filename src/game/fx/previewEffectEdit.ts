import { editLines } from '../../core/lineEdit';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import type { ParticleDef } from '../../formats/particles/particleDef';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { readFxDefinition } from '../../formats/particles/particleIni';
import type { FxListDef } from '../../formats/particles/particleIni';
import type { ObjectSnapshot } from '../objects/objectBlockEdits';
import { planEffectEdit } from './composedEffectEdits';
import type { EffectContentAction } from './composedEffectEdits';

export const previewEffectEdit = (
  snapshot: ObjectSnapshot,
  action: EffectContentAction,
  parse: (lines: string[]) => SageDocument,
): ParticleDef | FxListDef | undefined => {
  const lines = [...snapshot.lines];
  const seen =
    action.kind === 'setField'
      ? { ...action, block: action.block - snapshot.startLine, line: action.line === undefined ? undefined : action.line - snapshot.startLine }
      : action;
  const planned = planEffectEdit({ lines, parsed: parse(lines) }, { startLine: 0, lines }, seen, () => true);

  if (planned.kind !== 'edit') {
    return undefined;
  }

  const [definition] = findParticleDefinitions(editLines(lines, planned.edit).join('\n'));

  if (!definition) {
    return undefined;
  }
  return readFxDefinition(definition);
};
