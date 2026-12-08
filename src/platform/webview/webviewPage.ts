import { L10N_BLOCK_ID, getL10nBundle } from '../../core/l10n';
import { createNonce } from './webviewNonce';

export interface WebviewPage {
  style: string;
  body: string;
  script?: string;
  allow?: { img?: string; media?: string; script?: string; connect?: string; worker?: string };
  scriptFiles?: string[];
  styleSources?: string;
}

const renderL10nBlock = (): string => {
  const bundle = getL10nBundle();

  return bundle
    ? `<script type="application/json" id="${L10N_BLOCK_ID}">${JSON.stringify(bundle).replace(/</g, '\\u003c')}</script>`
    : '';
};

export const renderWebviewPage = ({
  style,
  body,
  script,
  allow = {},
  scriptFiles = [],
  styleSources,
}: WebviewPage): string => {
  const nonce = createNonce();
  const policy = [
    "default-src 'none'",
    allow.img && `img-src ${allow.img}`,
    allow.media && `media-src ${allow.media}`,
    allow.connect && `connect-src ${allow.connect}`,
    allow.worker && `worker-src ${allow.worker}`,
    `style-src ${styleSources ?? `'nonce-${nonce}'`}`,
    `script-src 'nonce-${nonce}'${allow.script ? ` ${allow.script}` : ''}`,
  ]
    .filter(Boolean)
    .join('; ');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${policy};">
<style nonce="${nonce}">${style}</style>
${renderL10nBlock()}
</head><body>
${body}
${scriptFiles.map((file) => `<script nonce="${nonce}" src="${file}"></script>`).join('\n')}
${script ? `<script nonce="${nonce}">${script}</script>` : ''}
</body></html>`;
};
