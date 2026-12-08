export type L10nBundle = Record<string, string | { message: string }>;

export interface L10nMessage {
  message: string;
  comment: string;
}

export const L10N_BLOCK_ID = 'bigfs-l10n';

let bundle: L10nBundle | undefined | null = null;

export const configureL10n = (contents: L10nBundle | undefined): void => {
  bundle = contents;
};

const readPageBundle = (): L10nBundle | undefined => {
  const page = globalThis as { document?: { getElementById?: (id: string) => { textContent: string | null } | null } };
  const text = typeof page.document?.getElementById === 'function' ? page.document.getElementById(L10N_BLOCK_ID)?.textContent : undefined;

  return text ? (JSON.parse(text) as L10nBundle) : undefined;
};

export const getL10nBundle = (): L10nBundle | undefined => {
  if (bundle === null) {
    bundle = readPageBundle();
  }
  return bundle;
};

export const l10n = {
  t: (message: string | L10nMessage, ...args: unknown[]): string => {
    const text = typeof message === 'string' ? translate(message) : translate(`${message.message}/${message.comment}`, message.message);

    return args.length
      ? text.replace(/\{(\d+)\}/g, (match, index: string) =>
          Number(index) < args.length ? String(args[Number(index)]) : match,
        )
      : text;
  },
  match: (message: string, text: string): string[] | undefined => {
    const order: number[] = [];
    const pattern = translate(message)
      .split(/(\{\d+\})/)
      .map((part) => {
        const index = /^\{(\d+)\}$/.exec(part)?.[1];

        if (index === undefined) {
          return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        order.push(Number(index));
        return '(.*?)';
      })
      .join('')
      .replace(/\(\.\*\?\)(?!.*\(\.\*\?\))/s, '(.*)');
    const found = new RegExp(pattern, 's').exec(text);

    return found ? order.map((_, position) => found[order.indexOf(position) + 1]) : undefined;
  },
};

const translate = (key: string, english = key): string => {
  const entry = getL10nBundle()?.[key];

  return typeof entry === 'string' ? entry : (entry?.message ?? english);
};
