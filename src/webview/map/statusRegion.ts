export const announce = (text: string): void => {
  const region = document.getElementById('status');

  if (!region) {
    return;
  }
  region.textContent = region.textContent === text ? `${text} ` : text;
};
