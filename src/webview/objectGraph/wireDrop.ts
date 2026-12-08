import { canWire } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort } from '../../game/objects/objectGraph';
import { l10n } from '../../core/l10n';

const isVowelWord = (word: string) => /^[aeiou]/i.test(word);

export const describeWireRefusal = (port: GraphPort, node: GraphNode): string | undefined => {
  if (port.locked) {
    return port.locked;
  }
  if (canWire(port, node)) {
    return undefined;
  }
  if (node.kind === 'missing') {
    return l10n.t('{0} is defined nowhere the game reads, so nothing can name it', node.title);
  }
  if (node.kind === 'module') {
    return l10n.t('{0} is a block of the object, which no field names', node.title);
  }
  if (node.kind === 'file' || !node.namespace) {
    return l10n.t('{0} is a file, not a definition', node.title);
  }

  const field = port.namespaces.join(l10n.t(' or '));
  const named = node.namespace;

  return isVowelWord(field)
    ? isVowelWord(named)
      ? l10n.t('An {0} field cannot name an {1}', field, named)
      : l10n.t('An {0} field cannot name a {1}', field, named)
    : isVowelWord(named)
      ? l10n.t('A {0} field cannot name an {1}', field, named)
      : l10n.t('A {0} field cannot name a {1}', field, named);
};
