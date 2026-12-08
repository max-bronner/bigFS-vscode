import type { PlaySoundRequest } from '../../core/soundClip';
import { createSoundButton } from './createSoundButton';
import { element } from './element';
import { countScripts, describePlayerList, describeScript } from './scriptTreeText';
import type { ScriptTreeNode, SideEntry, SoundCall } from './scriptTreeText';
import { l10n } from '../../core/l10n';

export interface ScriptTreeOptions {
  editable: boolean;
  postSound(request: PlaySoundRequest): void;
  onSetActive(at: number, active: boolean): void;
}

const renderCall = (call: SoundCall, options: ScriptTreeOptions): Node[] => {
  const nodes: Node[] = [
    document.createTextNode(call.name + (call.parameters.length ? '(' : '')),
  ];

  call.parameters.forEach((parameter, at) => {
    if (at) {
      nodes.push(document.createTextNode(', '));
    }
    nodes.push(document.createTextNode(parameter));
    if ((call.sounds ?? []).includes(at)) {
      nodes.push(createSoundButton(parameter, options.postSound, 'play'));
    }
  });
  if (call.parameters.length) {
    nodes.push(document.createTextNode(')'));
  }
  return nodes;
};

const joinCalls = (
  calls: SoundCall[],
  separator: string,
  options: ScriptTreeOptions,
): Node[] =>
  calls.flatMap((call, at) => [
    ...(at ? [document.createTextNode(separator)] : []),
    ...renderCall(call, options),
  ]);

const renderCallsAfter = (
  title: string,
  list: SoundCall[],
  options: ScriptTreeOptions,
): Node[] =>
  list.length
    ? [document.createTextNode(`${title} `), ...joinCalls(list, '; ', options)]
    : [];

export const SCRIPT_PATH_ATTRIBUTE = 'data-script-path';

const renderNodes = (
  nodes: readonly ScriptTreeNode[],
  parent: HTMLElement,
  options: ScriptTreeOptions,
  path: readonly number[],
): void => {
  for (const [place, node] of nodes.entries()) {
    const nodePath = [...path, place].join('/');
    const box = element('input');

    box.type = 'checkbox';
    box.checked = node.active;
    box.title = l10n.t('Active');
    box.disabled = !options.editable;
    box.onchange = () => options.onSetActive(node.activeAt, box.checked);
    if (node.kind === 'group') {
      const group = element('details', undefined, 'script');
      const summary = element('summary');

      group.setAttribute(SCRIPT_PATH_ATTRIBUTE, nodePath);
      summary.append(
        box,
        document.createTextNode(
          ` ${node.name}${node.subroutine ? l10n.t(' (subroutine)') : ''}`,
        ),
      );
      group.append(summary);
      renderNodes(node.children as ScriptTreeNode[], group, options, [...path, place]);
      parent.append(group);
    } else {
      const item = element('div', undefined, 'script');
      const label = element('label');

      item.setAttribute(SCRIPT_PATH_ATTRIBUTE, nodePath);
      label.append(box, document.createTextNode(describeScript(node)));
      if (node.comment) {
        label.title = node.comment;
      }
      const detail = element('div', undefined, 'calls');
      const parts = [
        node.conditions.length
          ? [
              document.createTextNode(l10n.t('IF ')),
              ...node.conditions.flatMap((and, at) => [
                ...(at ? [document.createTextNode(l10n.t(' OR '))] : []),
                ...joinCalls(and, l10n.t(' AND '), options),
              ]),
            ]
          : [],
        renderCallsAfter('THEN', node.actions, options),
        renderCallsAfter('ELSE', node.actionsFalse, options),
      ].filter((part) => part.length);

      parts.forEach((part, at) => {
        if (at) {
          detail.append(document.createTextNode(' · '));
        }
        detail.append(...part);
      });
      item.append(label, detail);
      parent.append(item);
    }
  }
};

export const createScriptTree = (
  lists: readonly (readonly ScriptTreeNode[])[],
  sides: readonly (readonly SideEntry[])[] | undefined,
  options: ScriptTreeOptions,
): HTMLDetailsElement => {
  const scripts = element('details');

  scripts.append(
    element(
      'summary',
      l10n.t('Scripts ({0})', lists.reduce((sum, list) => sum + countScripts(list), 0)),
    ),
  );
  lists.forEach((list, slot) => {
    if (!list.length) {
      return;
    }
    const player = element('details');

    player.append(
      element(
        'summary',
        describePlayerList(list, sides?.[slot], slot, sides !== undefined),
      ),
    );
    renderNodes(list, player, options, [slot]);
    scripts.append(player);
  });
  return scripts;
};

export const revealScriptPath = (tree: HTMLElement, path: readonly number[]): boolean => {
  const target = tree.querySelector<HTMLElement>(`[${SCRIPT_PATH_ATTRIBUTE}="${path.join('/')}"]`);

  if (!target) {
    return false;
  }
  for (let around = target.parentElement; around; around = around.parentElement) {
    if (around instanceof HTMLDetailsElement) {
      around.open = true;
    }
  }
  tree.querySelectorAll('.revealed').forEach((other) => other.classList.remove('revealed'));
  target.classList.add('revealed');
  target.tabIndex = -1;
  target.scrollIntoView({ block: 'center' });
  target.focus({ preventScroll: true });
  return true;
};
