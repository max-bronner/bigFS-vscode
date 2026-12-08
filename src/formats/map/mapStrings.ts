import { formatStrRecord, parseStringRecords } from '../str/sageStringRecords';

export interface MapStrings {
  name: string | undefined;
  description: string | undefined;
}

const DESCRIPTION_SUFFIX = '/Desc';

export const getMapStringKey = (mapName: string | undefined, stem: string): string => {
  if (mapName && /^map:\S+$/i.test(mapName.trim())) {
    return mapName.trim();
  }

  const word = stem.replace(/[^A-Za-z0-9_]/g, '');

  return `Map:${word || 'UserMap'}`;
};

export const readMapStrings = (text: string, key: string): MapStrings => {
  const records = parseStringRecords(text);
  const find = (label: string) => records.find((record) => record.label.toLowerCase() === label.toLowerCase())?.text;

  return { name: find(key), description: find(key + DESCRIPTION_SUFFIX) };
};

export const writeMapStrings = (text: string | undefined, key: string, strings: { name: string; description: string }): string => {
  const source = text ?? '';
  const eol = /\r\n/.test(source) || !source ? '\r\n' : '\n';
  const records = parseStringRecords(source);
  const wanted = [
    { label: key, text: strings.name.trim() },
    { label: key + DESCRIPTION_SUFFIX, text: strings.description.trim() },
  ];
  const replaced: { start: number; end: number; text: string }[] = [];
  const added: string[] = [];

  for (const { label, text: value } of wanted) {
    const record = records.find((candidate) => candidate.label.toLowerCase() === label.toLowerCase());
    const formatted = value ? formatStrRecord(label, value, eol) : '';

    if (record) {
      const isEndLast = record.span.end === source.length && !/\r?\n$/.test(source);

      replaced.push({ start: record.span.start, end: record.span.end, text: isEndLast ? formatted.replace(/\r?\n$/, '') : formatted });
    } else if (value) {
      added.push(formatted);
    }
  }

  let result = source;

  for (const { start, end, text: value } of replaced.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, start) + value + result.slice(end);
  }

  if (!added.length) {
    return result;
  }
  const separator = !result ? '' : /\r?\n$/.test(result) ? eol : eol + eol;

  return result + separator + added.join(eol);
};
