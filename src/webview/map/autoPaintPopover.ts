import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { AUTO_PAINT_CONDITIONS, MAX_AUTO_PAINT_RULES } from '../../game/terrain/autoPaint';
import type { AutoPaintCondition, AutoPaintRule } from '../../game/terrain/autoPaint';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';

export interface AutoPaintSettings {
  rules: AutoPaintRule[];
  isOn: boolean;
}

export interface AutoPaintPopoverHost {
  readonly settings: AutoPaintSettings;
  getClasses(): readonly MapTextureClass[];
  onChange(): void;
  applyToMap(): void;
}

export interface AutoPaintPopover {
  readonly element: HTMLElement;
  refresh(): void;
  close(): void;
}

const NEW_RULE: Omit<AutoPaintRule, 'textureClass'> = { condition: 'slopeAbove', value: 30 };

export const createAutoPaintPopover = (host: AutoPaintPopoverHost): AutoPaintPopover => {
  const menu = element('span', undefined, 'check-menu check-menu-below auto-paint');
  const button = element('button', undefined, 'check-menu-button');
  const panel = element('div', undefined, 'check-menu-list auto-paint-panel');
  const toggle = element('label', undefined, 'auto-paint-switch');
  const checkbox = element('input');
  const ruleList = element('div', undefined, 'auto-paint-rules');
  const add = element('button', l10n.t('Add rule'), 'tool-toggle');
  const apply = element('button', l10n.t('Apply to map'), 'tool-toggle');
  const { settings } = host;

  button.type = 'button';
  button.title = l10n.t('Rules that pick the texture by slope and height');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', l10n.t('Auto-paint rules'));
  panel.hidden = true;
  checkbox.type = 'checkbox';
  toggle.append(checkbox, l10n.t(' Brush paints by the rules'));
  toggle.title = l10n.t('The brush paints each cell with the texture of the first rule it passes, leaving cells no rule takes');
  add.type = 'button';
  add.title = l10n.t('Adds a rule at the end, the last to be tried');
  apply.type = 'button';
  apply.title = l10n.t('Paints every cell of the map by the rules, as one undo step');
  panel.append(toggle, element('div', l10n.t('First rule a cell passes wins'), 'texture-reason muted'), ruleList, element('div', undefined, 'auto-paint-actions'));
  panel.lastElementChild!.append(add, apply);
  menu.append(button, panel);

  const changed = () => {
    show();
    host.onChange();
  };

  const showButton = () => {
    button.textContent = l10n.t('Auto-paint{0} ▾', settings.isOn ? l10n.t(' on') : '');
    button.setAttribute('aria-pressed', String(settings.isOn));
  };

  const createRow = (rule: AutoPaintRule, index: number, classes: readonly MapTextureClass[]) => {
    const row = element('div', undefined, 'auto-paint-rule');
    const condition = element('select');
    const value = element('input');
    const texture = element('select');
    const up = element('button', '↑', 'tool-toggle');
    const down = element('button', '↓', 'tool-toggle');
    const remove = element('button', '✕', 'tool-toggle');
    const unit = AUTO_PAINT_CONDITIONS.find((entry) => entry.condition === rule.condition)?.unit ?? '';

    condition.setAttribute('aria-label', l10n.t('Rule {0} test', index + 1));
    condition.append(...AUTO_PAINT_CONDITIONS.map((entry) => Object.assign(element('option', entry.label), { value: entry.condition })));
    condition.value = rule.condition;
    condition.onchange = () => {
      rule.condition = condition.value as AutoPaintCondition;
      changed();
    };
    value.type = 'number';
    value.step = '1';
    value.value = String(rule.value);
    value.setAttribute('aria-label', l10n.t('Rule {0} value{1}', index + 1, unit === '°' ? l10n.t(' in degrees') : l10n.t(' in world units')));
    value.onchange = () => {
      const number = Number(value.value);

      if (Number.isFinite(number)) {
        rule.value = rule.condition === 'slopeAbove' ? Math.min(Math.max(number, 0), 90) : number;
      }
      changed();
    };
    texture.setAttribute('aria-label', l10n.t('Rule {0} texture', index + 1));
    texture.append(...classes.map((entry, textureClass) => Object.assign(element('option', entry.name), { value: String(textureClass) })));
    texture.value = String(rule.textureClass);
    texture.onchange = () => {
      rule.textureClass = Number(texture.value);
      changed();
    };

    const move = (to: number) => {
      settings.rules.splice(index, 1);
      settings.rules.splice(to, 0, rule);
      changed();
    };

    for (const [control, label, action, isDisabled] of [
      [up, l10n.t('Move rule {0} up', index + 1), () => move(index - 1), index === 0],
      [down, l10n.t('Move rule {0} down', index + 1), () => move(index + 1), index === settings.rules.length - 1],
      [remove, l10n.t('Remove rule {0}', index + 1), () => {
        settings.rules.splice(index, 1);
        changed();
      }, false],
    ] as const) {
      control.type = 'button';
      control.title = label;
      control.setAttribute('aria-label', label);
      control.disabled = isDisabled;
      control.onclick = action;
    }
    row.append(condition, value, ...(unit ? [unit] : []), ' → ', texture, up, down, remove);
    return row;
  };

  const show = () => {
    const classes = host.getClasses();

    settings.rules.splice(0, settings.rules.length, ...settings.rules.filter((rule) => classes[rule.textureClass]));
    showButton();
    checkbox.checked = settings.isOn;
    ruleList.replaceChildren(
      ...(settings.rules.length
        ? settings.rules.map((rule, index) => createRow(rule, index, classes))
        : [element('div', classes.length ? l10n.t('No rules yet') : l10n.t('This map has no textures yet'), 'texture-reason muted')]),
    );
    add.disabled = !classes.length || settings.rules.length >= MAX_AUTO_PAINT_RULES;
    apply.disabled = !settings.rules.length;
  };

  const onOutside = (event: PointerEvent) => {
    if (!menu.contains(event.target as Node)) {
      close();
    }
  };

  const open = () => {
    show();
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    checkbox.focus();
  };

  function close() {
    if (panel.hidden) {
      return;
    }
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
  }

  button.onclick = () => (panel.hidden ? open() : close());
  checkbox.onchange = () => {
    settings.isOn = checkbox.checked;
    changed();
  };
  add.onclick = () => {
    settings.rules.push({ ...NEW_RULE, textureClass: 0 });
    changed();
  };
  apply.onclick = () => host.applyToMap();
  panel.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      close();
      button.focus();
    }
  });

  return {
    element: menu,
    refresh() {
      showButton();
      if (!panel.hidden) {
        show();
      }
    },
    close,
  };
};
