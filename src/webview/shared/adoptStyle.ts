const adopted = new Set<string>();

export const adoptStyle = (css: string): void => {
  if (adopted.has(css) || typeof CSSStyleSheet === 'undefined' || !document.adoptedStyleSheets) {
    return;
  }

  const sheet = new CSSStyleSheet();

  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  adopted.add(css);
};
