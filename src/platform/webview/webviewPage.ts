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

export const BASE_STYLE = `
body.vscode-dark, body.vscode-high-contrast { color-scheme: dark; }
body.vscode-light, body.vscode-high-contrast-light { color-scheme: light; }
:where(button) { font: inherit; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; padding: 2px 8px; cursor: pointer; }
:where(button:hover:not(:disabled)) { background: var(--vscode-button-secondaryHoverBackground); }
:where(button:disabled) { opacity: 0.5; cursor: default; }
:where(input:not([type]), input[type=text], input[type=number], input[type=search], textarea) { font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; padding: 2px 4px; }
:where(select) { font: inherit; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); border-radius: 2px; }
:where(input:focus, select:focus, textarea:focus, button:focus-visible) { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
:where(input[type=checkbox], input[type=radio], input[type=range]) { accent-color: var(--vscode-focusBorder); }
`;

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
<style nonce="${nonce}">${BASE_STYLE}${style}</style>
${renderL10nBlock()}
</head><body>
${body}
${scriptFiles.map((file) => `<script nonce="${nonce}" src="${file}"></script>`).join('\n')}
${script ? `<script nonce="${nonce}">${script}</script>` : ''}
</body></html>`;
};
