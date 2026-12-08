import type { NamespaceFamily } from './namespaceStyle';

const SVG = 'http://www.w3.org/2000/svg';

export const createFamilyIcon = (family: NamespaceFamily): SVGSVGElement => {
  const icon = document.createElementNS(SVG, 'svg');
  const path = document.createElementNS(SVG, 'path');

  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('class', 'family-icon');
  icon.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', family.icon);
  icon.append(path);
  return icon;
};

export const paintFamily = (target: HTMLElement | SVGElement, family: NamespaceFamily): void => {
  target.style.setProperty('--hue', String(family.hue));
  target.style.setProperty('--chroma', String(family.chroma));
};
