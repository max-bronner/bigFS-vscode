import { clampColour, convertHsvToRgb, convertRgbToHsv, formatCssColour, formatHexColour, isSameColour, readHexColour, roundToScale } from '../../core/rgbaColour';
import type { ChannelScale, HsvColour, RgbaColour } from '../../core/rgbaColour';
import { l10n } from '../../core/l10n';
import { adoptStyle } from './adoptStyle';
import { COLOUR_PICKER_STYLE } from './colourPickerStyle';
import { createColourSession } from './createColourSession';
import { element } from './element';
import { followPointer } from './followPointer';

export interface ColourPickerOptions {
  value: RgbaColour;
  label: string;
  hasAlpha?: boolean;
  scale?: ChannelScale;
  onInput?(colour: RgbaColour): void;
  onChange?(colour: RgbaColour): void;
  shouldCommitOnClose?: boolean;
  onClose?(): void;
}

export interface ColourPicker {
  readonly element: HTMLButtonElement;
  value: RgbaColour;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
}

interface EyeDropperConstructor {
  new (): { open(): Promise<{ sRGBHex: string }> };
}

interface OpenPopover {
  root: HTMLElement;
  close(returnFocus: boolean): void;
  refresh(): void;
}

const RECENT_LIMIT = 8;

const recentColours: RgbaColour[] = [];

let openPicker: { picker: ColourPicker; root: HTMLElement } | undefined;

export const findColourPickerSwatch = (node: Node | null): HTMLButtonElement | undefined =>
  node && openPicker?.root.contains(node) ? openPicker.picker.element : undefined;

const rememberColour = (colour: RgbaColour): void => {
  const index = recentColours.findIndex((each) => formatHexColour(each, true) === formatHexColour(colour, true));

  if (index >= 0) {
    recentColours.splice(index, 1);
  }
  recentColours.unshift({ ...colour });
  recentColours.length = Math.min(recentColours.length, RECENT_LIMIT);
};

const formatChannel = (channel: number, scale: ChannelScale): string =>
  String(+(channel * scale).toFixed(scale === 255 ? 2 : 3));

const createFill = (hasAlpha: boolean): HTMLSpanElement => element('span', undefined, hasAlpha ? 'colour-swatch-fill colour-checkers' : 'colour-swatch-fill');

const paintFill = (fill: HTMLElement, colour: RgbaColour, hasAlpha: boolean): void => {
  const shown = clampColour(colour);
  const css = formatCssColour({ ...shown, alpha: hasAlpha ? shown.alpha : 1 });

  fill.style.backgroundImage = hasAlpha
    ? `linear-gradient(${css}, ${css}), repeating-conic-gradient(var(--colour-checker) 0 25%, transparent 0 50%)`
    : 'none';
  fill.style.backgroundColor = hasAlpha ? 'transparent' : css;
  fill.style.backgroundSize = hasAlpha ? '8px 8px' : '';
};

export const createColourPicker = (options: ColourPickerOptions): ColourPicker => {
  adoptStyle(COLOUR_PICKER_STYLE);

  const hasAlpha = options.hasAlpha ?? false;
  const scale = options.scale ?? 255;
  const swatch = element('button', undefined, 'colour-swatch');
  const swatchFill = createFill(hasAlpha);
  let value: RgbaColour = { ...options.value };
  let hsv = convertRgbToHsv(value);
  let popover: OpenPopover | undefined;

  const describe = () => `${options.label}: ${formatHexColour(value, hasAlpha)}`;
  const paintSwatch = () => {
    paintFill(swatchFill, value, hasAlpha);
    swatch.title = describe();
  };

  const createPopover = (): OpenPopover => {
    const opening = { ...value };
    const session = createColourSession(opening, options.shouldCommitOnClose ?? false);
    const root = element('div', undefined, 'colour-picker');
    const square = element('div', undefined, 'colour-square');
    const squareThumb = element('span', undefined, 'colour-thumb');
    const hue = element('div', undefined, 'colour-strip colour-hue');
    const hueThumb = element('span', undefined, 'colour-thumb');
    const alpha = element('div', undefined, 'colour-strip colour-checkers');
    const alphaFill = element('span', undefined, 'colour-alpha-fill');
    const alphaThumb = element('span', undefined, 'colour-thumb');
    const compare = element('span', undefined, 'colour-compare colour-checkers');
    const before = element('span');
    const after = element('span');
    const hex = element('input', undefined, 'colour-hex');
    const channels = element('div', undefined, 'colour-channels');
    const recent = element('div', undefined, 'colour-recent');
    const channelNames = hasAlpha ? (['red', 'green', 'blue', 'alpha'] as const) : (['red', 'green', 'blue'] as const);
    const channelLetters = { red: 'R', green: 'G', blue: 'B', alpha: 'A' };
    const channelLabels = { red: l10n.t('Red'), green: l10n.t('Green'), blue: l10n.t('Blue'), alpha: l10n.t('Alpha') };
    const channelInputs = channelNames.map((name) => {
      const input = element('input');
      const field = element('label', channelLetters[name], 'colour-channel');

      input.type = 'number';
      input.min = '0';
      input.max = String(scale);
      input.step = scale === 255 ? '1' : '0.001';
      input.setAttribute('aria-label', channelLabels[name]);
      input.oninput = () => {
        const number = Number(input.value.replace(',', '.'));
        const isValid = input.value.trim() !== '' && Number.isFinite(number) && number >= 0 && number <= scale;

        input.classList.toggle('invalid', !isValid);
        if (isValid) {
          setColour({ ...value, [name]: number / scale }, input);
        }
      };
      input.onchange = () => {
        input.classList.remove('invalid');
        paint();
        commit();
      };
      field.append(input);
      channels.append(field);
      return { name, input };
    });
    let placeFrame: number | undefined;
    const observer = new MutationObserver((mutations) => {
      if (placeFrame === undefined && mutations.some((mutation) => !root.contains(mutation.target))) {
        placeFrame = requestAnimationFrame(() => {
          placeFrame = undefined;
          place();
        });
      }
    });

    const paint = (typing?: HTMLInputElement) => {
      const shown = clampColour(value);
      const pure = formatCssColour({ ...convertHsvToRgb({ hue: hsv.hue, saturation: 1, value: 1 }), alpha: 1 });
      const opaque = formatCssColour({ ...shown, alpha: 1 });

      square.style.backgroundColor = pure;
      squareThumb.style.left = `${hsv.saturation * 100}%`;
      squareThumb.style.top = `${(1 - hsv.value) * 100}%`;
      square.setAttribute('aria-valuetext', l10n.t('Saturation {0}%, brightness {1}%', Math.round(hsv.saturation * 100), Math.round(hsv.value * 100)));
      hueThumb.style.left = `${(hsv.hue / 360) * 100}%`;
      hue.setAttribute('aria-valuenow', String(Math.round(hsv.hue)));
      alphaFill.style.backgroundImage = `linear-gradient(to right, transparent, ${opaque})`;
      alphaThumb.style.left = `${shown.alpha * 100}%`;
      alpha.setAttribute('aria-valuenow', String(Math.round(shown.alpha * 100)));
      paintFill(after, value, hasAlpha);
      if (typing !== hex) {
        hex.value = formatHexColour(value, hasAlpha);
        hex.classList.remove('invalid');
      }
      for (const { name, input } of channelInputs) {
        if (input !== typing) {
          input.value = formatChannel(value[name], scale);
          input.classList.remove('invalid');
        }
      }
      paintSwatch();
    };

    const setColour = (colour: RgbaColour, typing?: HTMLInputElement) => {
      value = colour;
      hsv = convertRgbToHsv(colour, hsv);
      paint(typing);
      options.onInput?.({ ...value });
    };

    const setHsv = (next: HsvColour) => {
      const rgb = convertHsvToRgb(next);

      hsv = next;
      value = { red: roundToScale(rgb.red, scale), green: roundToScale(rgb.green, scale), blue: roundToScale(rgb.blue, scale), alpha: value.alpha };
      paint();
      options.onInput?.({ ...value });
    };

    const setAlpha = (next: number) => {
      value = { ...value, alpha: roundToScale(next, scale) };
      paint();
      options.onInput?.({ ...value });
    };

    const commit = (isClosing = false) => {
      const change = session.commit(value, isClosing);

      if (change) {
        rememberColour(change);
        renderRecent();
        options.onChange?.(change);
      }
    };

    const attachDrag = (area: HTMLElement, place: (x: number, y: number) => void, step: (dx: number, dy: number) => void) => {
      const follow = (event: PointerEvent) => {
        const box = area.getBoundingClientRect();
        const unit = (at: number, start: number, size: number) => Math.min(1, Math.max(0, (at - start) / Math.max(1, size)));

        place(unit(event.clientX, box.left, box.width), unit(event.clientY, box.top, box.height));
      };

      area.tabIndex = 0;
      area.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        area.focus();
        follow(event);
        followPointer(
          (moved) => {
            if (popover?.root === root) {
              follow(moved);
            }
          },
          () => {
            if (popover?.root === root) {
              commit();
            }
          },
          { element: area, pointerId: event.pointerId },
        );
      });
      area.addEventListener('keydown', (event) => {
        const size = event.shiftKey ? 10 : 1;
        const moves: Record<string, [number, number]> = { ArrowLeft: [-size, 0], ArrowRight: [size, 0], ArrowUp: [0, size], ArrowDown: [0, -size] };
        const move = moves[event.key];

        if (move) {
          event.preventDefault();
          step(...move);
        }
      });
    };

    const close = (returnFocus: boolean, isCancelled = false) => {
      if (popover?.root !== root) {
        return;
      }
      popover = undefined;
      if (placeFrame !== undefined) {
        cancelAnimationFrame(placeFrame);
      }
      if (openPicker?.picker === picker) {
        openPicker = undefined;
      }
      observer.disconnect();
      root.remove();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      swatch.setAttribute('aria-expanded', 'false');
      if (returnFocus && swatch.isConnected) {
        swatch.focus();
      }
      if (isCancelled) {
        const { change } = session.cancel();

        if (change) {
          options.onChange?.(change);
        }
      } else {
        commit(true);
      }
      options.onClose?.();
    };

    const outside = (event: Event) => {
      const target = event.target as Node;

      if (!root.contains(target) && !swatch.contains(target)) {
        close(false);
      }
    };

    const place = () => {
      if (!swatch.isConnected) {
        close(false);
        return;
      }

      const anchor = swatch.getBoundingClientRect();
      const box = root.getBoundingClientRect();
      let top = anchor.bottom + 4;

      if (top + box.height > window.innerHeight - 2 && anchor.top - box.height - 4 >= 0) {
        top = anchor.top - box.height - 4;
      }
      root.style.left = `${Math.max(2, Math.min(anchor.left, window.innerWidth - box.width - 2))}px`;
      root.style.top = `${Math.max(2, Math.min(top, window.innerHeight - box.height - 2))}px`;
    };

    const renderRecent = () => {
      recent.replaceChildren(
        ...recentColours.map((colour) => {
          const button = element('button');
          const fill = createFill(hasAlpha);
          const text = formatHexColour(colour, hasAlpha);

          button.type = 'button';
          button.title = text;
          button.setAttribute('aria-label', l10n.t('Recent colour {0}', text));
          paintFill(fill, colour, hasAlpha);
          button.append(fill);
          button.onclick = () => {
            setColour({ ...colour, alpha: hasAlpha ? colour.alpha : value.alpha });
            commit();
          };
          return button;
        }),
      );
    };

    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', options.label);
    root.tabIndex = -1;
    square.setAttribute('role', 'slider');
    square.setAttribute('aria-label', l10n.t('Saturation and brightness'));
    hue.setAttribute('role', 'slider');
    hue.setAttribute('aria-label', l10n.t('Hue'));
    hue.setAttribute('aria-valuemin', '0');
    hue.setAttribute('aria-valuemax', '360');
    alpha.setAttribute('role', 'slider');
    alpha.setAttribute('aria-label', l10n.t('Alpha'));
    alpha.setAttribute('aria-valuemin', '0');
    alpha.setAttribute('aria-valuemax', '100');
    square.append(squareThumb);
    hue.append(hueThumb);
    alpha.append(alphaFill, alphaThumb);
    attachDrag(
      square,
      (x, y) => setHsv({ hue: hsv.hue, saturation: x, value: 1 - y }),
      (dx, dy) =>
        setHsv({
          hue: hsv.hue,
          saturation: Math.min(1, Math.max(0, hsv.saturation + dx / 100)),
          value: Math.min(1, Math.max(0, hsv.value + dy / 100)),
        }),
    );
    attachDrag(
      hue,
      (x) => setHsv({ ...hsv, hue: x * 360 }),
      (dx, dy) => setHsv({ ...hsv, hue: Math.min(360, Math.max(0, hsv.hue + dx + dy)) }),
    );
    attachDrag(
      alpha,
      (x) => setAlpha(x),
      (dx, dy) => setAlpha(Math.min(1, Math.max(0, clampColour(value).alpha + (dx + dy) / 100))),
    );
    before.title = l10n.t('Opening colour; click to go back to it');
    paintFill(before, opening, hasAlpha);
    before.onclick = () => setColour({ ...opening });
    compare.append(before, after);
    hex.type = 'text';
    hex.spellcheck = false;
    hex.setAttribute('aria-label', l10n.t('Hex code'));
    hex.oninput = () => {
      const colour = readHexColour(hex.value);

      hex.classList.toggle('invalid', !colour);
      if (colour) {
        setColour({ ...colour, alpha: hasAlpha ? colour.alpha : value.alpha }, hex);
      }
    };
    hex.onchange = () => {
      paint();
      commit();
    };

    const hexRow = element('div', undefined, 'colour-row');

    hexRow.append(compare, hex);
    if ('EyeDropper' in window) {
      const dropper = element('button', '⊙');
      const EyeDropper = (window as unknown as { EyeDropper: EyeDropperConstructor }).EyeDropper;

      dropper.type = 'button';
      dropper.title = l10n.t('Pick a colour from the screen');
      dropper.setAttribute('aria-label', dropper.title);
      dropper.onclick = () => {
        new EyeDropper()
          .open()
          .then(({ sRGBHex }) => {
            const colour = readHexColour(sRGBHex);

            if (colour && popover?.root === root) {
              setColour({ ...colour, alpha: value.alpha });
              commit();
            }
          })
          .catch(() => undefined);
      };
      hexRow.append(dropper);
    }
    channels.style.gridTemplateColumns = `repeat(${channelInputs.length}, 1fr)`;
    root.append(square, hue, ...(hasAlpha ? [alpha] : []), hexRow, channels, recent);
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!isSameColour(value, opening)) {
          setColour({ ...opening });
        }
        close(true, true);
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLButtonElement)) {
        close(true);
      } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        return;
      } else if (event.key !== 'Tab') {
        event.stopPropagation();
        return;
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
    root.addEventListener('focusout', (event) => {
      const next = event.relatedTarget as Node | null;

      if (next && !root.contains(next) && next !== swatch) {
        close(false);
      }
    });
    root.addEventListener('contextmenu', (event) => event.stopPropagation());
    renderRecent();
    document.body.append(root);
    paint();
    place();
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    swatch.setAttribute('aria-expanded', 'true');
    square.focus();
    return { root, close, refresh: () => paint() };
  };

  const picker: ColourPicker = {
    element: swatch,
    get value() {
      return { ...value };
    },
    set value(colour: RgbaColour) {
      value = { ...colour };
      hsv = convertRgbToHsv(value, hsv);
      paintSwatch();
      popover?.refresh();
    },
    get isOpen() {
      return popover !== undefined;
    },
    open() {
      if (popover || swatch.disabled) {
        return;
      }
      openPicker?.picker.close();
      hsv = convertRgbToHsv(value, hsv);
      popover = createPopover();
      openPicker = { picker, root: popover.root };
    },
    close() {
      popover?.close(false);
    },
  };

  swatch.type = 'button';
  swatch.setAttribute('aria-label', options.label);
  swatch.setAttribute('aria-haspopup', 'dialog');
  swatch.setAttribute('aria-expanded', 'false');
  swatch.append(swatchFill);
  swatch.addEventListener('click', () => (popover ? popover.close(true) : picker.open()));
  paintSwatch();
  return picker;
};
