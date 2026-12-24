export const toCallName = (name: string): string => {
  const words = name.toLowerCase().split('_').filter(Boolean).join(' ');

  return words ? words[0].toUpperCase() + words.slice(1) : name;
};
