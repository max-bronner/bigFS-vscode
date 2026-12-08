import { FILE_USES } from '../../formats/ini/sageIniEntries';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { findOwningTemplate } from '../../game/objects/findOwningTemplate';
import { listContextNames } from '../../game/modelExchange/listContextNames';
import { composeEffectiveObject } from '../../services/ini/effectiveObject';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { readWorkspaceLines } from '../../services/ini/workspaceText';

const MAX_OBJECTS = 8;
const MODEL_FIELDS = new Set(['model', 'modelname']);

export const findModelContextNames = async (
  modelFile: string,
  index: SageIniIndex,
  documents: SageIniDocuments,
): Promise<string[]> => {
  await index.whenReady();

  const schema = await documents.getSchema();
  const uses = index.findReferences(FILE_USES, modelFile).filter((use) => MODEL_FIELDS.has(use.field ?? ''));
  const texts: string[] = [];
  const seen = new Set<string>();

  for (const use of uses) {
    if (seen.size >= MAX_OBJECTS) {
      break;
    }
    const blocks = parseSageIni(await readWorkspaceLines(use.uri), schema).blocks;
    const owner = findOwningTemplate(blocks, use.line);
    const key = owner && `${use.uri.toString()}#${owner.startLine}`;

    if (!owner || !key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    const composed = await composeEffectiveObject(documents, index, use.uri, owner.startLine);

    if (composed) {
      texts.push(composed);
    }
  }
  return listContextNames(texts);
};
