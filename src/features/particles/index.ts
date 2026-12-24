import type { ExtensionContext } from 'vscode';
import { SAGE_INI_LANGUAGE } from '../../constants';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import type { Services } from '../../services/createServices';
import { registerObjectPreview } from './objectPreview';
import { registerParticlePreview } from './particlePreview';
import { registerParticleTemplates } from './particleTemplates';

export const registerParticles = (
  context: ExtensionContext,
  { iniDocuments, iniIndex, locator, textureOverrides, archives, gameView }: Services,
): void => {
  const selector = { language: SAGE_INI_LANGUAGE };

  context.subscriptions.push(
    ...registerObjectPreview(
      context,
      selector,
      iniDocuments,
      iniIndex,
      locator,
      textureOverrides,
    ),
    ...registerParticlePreview(
      context,
      selector,
      { archives, gameView, index: iniIndex, documents: iniDocuments, targets: createWriteTargetStore(context.workspaceState) },
      locator,
    ),
    registerParticleTemplates(),
  );
};
