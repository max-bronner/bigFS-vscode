import * as vscode from 'vscode';
import { formatCount } from '../../core/messages';
import { findAssetReferences } from '../../formats/ini/sageIniAssets';
import { resolveAudio } from '../../game/audio/sageAudioResolve';
import type { AudioLookup } from '../../game/audio/sageAudioResolve';
import type { SageDocument, SageToken } from '../../formats/ini/sageIniParser';

const escapeMarkdown = (text: string) =>
  text.replace(/[\\`*_{}[\]()<>#+!|-]/g, '\\$&');
const MAX_HOVER_LINKS = 12;

const toCodeSpan = (text: string) => `\`${text.replace(/`/g, "'")}\``;

const toCommandLink = (title: string, command: string, args: unknown[]) =>
  `[${escapeMarkdown(title)}](command:${command}?${encodeURIComponent(JSON.stringify(args)).replace(/[()]/g, (bracket) => (bracket === '(' ? '%28' : '%29'))})`;

export const describeSound = async (
  lookup: AudioLookup,
  parsed: SageDocument,
  line: number,
  token: SageToken,
  documentUri: vscode.Uri,
): Promise<vscode.MarkdownString | undefined> => {
  const reference = findAssetReferences(parsed).find(
    (each) =>
      each.kind === 'sound' &&
      each.line === line &&
      each.start <= token.start &&
      token.start < each.end,
  );
  const text = new vscode.MarkdownString();

  text.isTrusted = { enabledCommands: ['bigfs.playSound', 'bigfs.openSound'] };

  if (reference) {
    text.appendMarkdown(
      vscode.l10n.t('{0} — sound\n\n{1} · {2}', toCodeSpan(reference.name), toCommandLink(vscode.l10n.t('▶ Play'), 'bigfs.playSound', [reference.name, documentUri.toString()]), toCommandLink(vscode.l10n.t('Open file'), 'bigfs.openSound', [reference.name, documentUri.toString()])),
    );
    return text;
  }

  const variants = await resolveAudio(token.text, lookup);

  if (!variants.length) {
    return undefined;
  }

  const shown = variants.slice(0, MAX_HOVER_LINKS);

  text.appendMarkdown(
    vscode.l10n.t('{0} — {1}', toCodeSpan(token.text), formatCount(variants.length, vscode.l10n.t('sound'), vscode.l10n.t('sounds'))) + '\n\n' +
      shown
        .map(
          (variant) =>
            vscode.l10n.t('{0}{1} ({2})', variants.length > 1 ? `${escapeMarkdown(variant.label)}: ` : '', toCommandLink(`▶ ${variant.file}`, 'bigfs.playSound', [variant.file, documentUri.toString()]), toCommandLink('open', 'bigfs.openSound', [variant.file, documentUri.toString()])),
        )
        .join(variants.length > 1 ? '\n\n' : ' · ') +
      (variants.length > shown.length
        ? vscode.l10n.t('\n\n…and {0} more; use the Play lens', variants.length - shown.length)
        : ''),
  );
  return text;
};
