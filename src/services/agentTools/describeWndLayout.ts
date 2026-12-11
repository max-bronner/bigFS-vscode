import { findField, parseWnd, readDrawItems, splitLabelledItems } from '../../formats/wnd/wndLayout';
import type { WndWindow } from '../../formats/wnd/wndLayout';
import { getGameFiles } from '../../game/install/gameView';
import type { GameViewNode } from '../archives/gameViewModel';
import type { AgentToolContext } from './agentTool';
import { formatList } from './formatToolResult';
import type { Paging } from './formatToolResult';
import type { ToolFolder } from './resolveToolFolder';

export type WndView = 'summary' | 'connections';

export interface WndDescribeOptions {
  view: WndView;
  isFull: boolean;
  paging: Paging;
}

const MAX_MOVIES_SEARCHED = 200;

const CALLBACK_ROLES: Record<string, string> = {
  SYSTEMCALLBACK: 'system: the window\'s messages, such as a button click or a list selection',
  INPUTCALLBACK: 'input: mouse and key input over the window',
  TOOLTIPCALLBACK: 'tooltip: builds the tooltip text',
  DRAWCALLBACK: 'draw: draws the window in place of its draw data',
};

const LAYOUT_ROLES: Record<string, string> = {
  LAYOUTINIT: 'runs when the layout is created',
  LAYOUTUPDATE: 'runs every frame while it is shown',
  LAYOUTSHUTDOWN: 'runs when it is closed',
};

const unquote = (value: string | undefined) => value?.trim().replace(/^"(.*)"$/, '$1');

interface TreeWindow {
  window: WndWindow;
  name: string;
  depth: number;
}

const flatten = (windows: readonly WndWindow[], depth = 0): TreeWindow[] =>
  windows.flatMap((window) => [{ window, name: unquote(findField(window, 'NAME')?.value) ?? '(no name)', depth }, ...flatten(window.children, depth + 1)]);

const formatRect = (window: WndWindow): string => {
  const items = new Map(splitLabelledItems(findField(window, 'SCREENRECT')?.value ?? ''));
  const [left, top] = (items.get('UPPERLEFT') ?? []).map(Number);
  const [right, bottom] = (items.get('BOTTOMRIGHT') ?? []).map(Number);

  return [left, top, right, bottom].every(Number.isFinite) ? ` at ${left},${top} ${right - left}×${bottom - top}` : '';
};

const findLoadingMovies = async (context: AgentToolContext, root: GameViewNode, fileName: string): Promise<{ movies: string[]; searched: number; total: number }> => {
  const movies = getGameFiles(root).filter((node) => /\.apt$/i.test(node.path));
  const wanted = fileName.toLowerCase();
  const found: string[] = [];

  for (const node of movies.slice(0, MAX_MOVIES_SEARCHED)) {
    const bytes = await context.readGameFile(node.winner!.ref);

    if (bytes && Buffer.from(bytes).toString('latin1').toLowerCase().includes(wanted)) {
      found.push(node.winner!.entryPath);
    }
  }
  return { movies: found, searched: Math.min(movies.length, MAX_MOVIES_SEARCHED), total: movies.length };
};

export const describeWndLayout = async (
  context: AgentToolContext,
  folder: ToolFolder,
  root: GameViewNode,
  file: { node: GameViewNode; bytes: Uint8Array; heading: string },
  options: WndDescribeOptions,
): Promise<string[]> => {
  const layout = parseWnd(Buffer.from(file.bytes).toString('latin1'));
  const windows = flatten(layout.windows);
  const read = (window: WndWindow, key: string) => unquote(findField(window, key)?.value);
  const problems = layout.problems.length ? [`${layout.problems.length} problems while reading, the first: ${layout.problems[0].message}`] : [];

  if (options.view === 'summary') {
    const labels = new Set<string>();
    const callbacks = new Set<string>();
    const images = new Set<string>();
    const rows = windows.map(({ window, name, depth }) => {
      const label = read(window, 'TEXT');
      const tooltip = read(window, 'TOOLTIPTEXT');

      [label, tooltip].filter((each): each is string => !!each && each.includes(':')).forEach((each) => labels.add(each));
      Object.keys(CALLBACK_ROLES)
        .map((key) => read(window, key))
        .filter((each): each is string => !!each && each !== '[None]')
        .forEach((each) => callbacks.add(each));
      window.fields.filter(({ key }) => key.toUpperCase().endsWith('DRAWDATA')).forEach(({ value }) => readDrawItems(value).forEach(({ image }) => image && images.add(image)));
      return `${'  '.repeat(depth)}${read(window, 'WINDOWTYPE') ?? 'WINDOW'} ${name}${formatRect(window)}${label ? ` text ${label}` : ''}${options.isFull && tooltip ? ` tooltip ${tooltip}` : ''}${options.isFull && read(window, 'STATUS') ? ` status ${read(window, 'STATUS')}` : ''}`;
    });

    return [
      `WND layout ${file.heading}`,
      ...(layout.fields.length ? [`Layout: ${layout.fields.map(({ key, value }) => `${key} = ${value}`).join('; ')}`] : []),
      ...formatList('Windows (type name at x,y width×height, text label); bigfs_editWnd takes the name', rows, options.paging),
      ...formatList('Text labels (bigfs_lookupString reads them)', [...labels], options.paging),
      ...formatList('Callbacks', [...callbacks], options.paging),
      ...formatList('Images (MappedImage names)', [...images], options.paging),
      ...problems,
      'More: view=connections (each callback\'s role, labels and images resolved, fonts, the movies that load it); bigfs_readGameFile reads the text.',
    ];
  }

  const callbacks = windows.flatMap(({ window, name }) =>
    Object.entries(CALLBACK_ROLES).flatMap(([key, role]) => {
      const value = read(window, key);

      return value && value !== '[None]' ? [`${name}: ${key} = ${value} (${role})`] : [];
    }),
  );
  const layoutCallbacks = layout.fields.flatMap(({ key, value }) => (LAYOUT_ROLES[key.toUpperCase()] ? [`${key} = ${value} (${LAYOUT_ROLES[key.toUpperCase()]})`] : []));
  const texts = windows.flatMap(({ window, name }) =>
    ['TEXT', 'TOOLTIPTEXT'].flatMap((key) => {
      const value = read(window, key);

      if (!value) {
        return [];
      }

      const found = value.includes(':') ? context.index.findString(value, folder.from) : undefined;

      return [`${name}: ${key} ${value}${value.includes(':') ? (found ? ` → "${found.text.length > 60 ? `${found.text.slice(0, 60)}…` : found.text}"` : ' (MISSING in the string tables)') : ' (literal text)'}`];
    }),
  );
  const images = new Map<string, string[]>();

  windows.forEach(({ window, name }) =>
    window.fields
      .filter(({ key }) => key.toUpperCase().endsWith('DRAWDATA'))
      .forEach(({ key, value }) => readDrawItems(value).forEach(({ image }, slot) => image && images.set(image, [...(images.get(image) ?? []), `${name} ${key}[${slot}]`]))),
  );

  const imageRows = [...images].map(([image, uses]) => {
    const [definition] = context.index.findDefinitions('MappedImage', image, folder.from);
    const place = definition && context.describeFile(definition.uri);

    return `${image}${place ? ` → MappedImage in ${place.gamePath ?? place.address}:${definition.line + 1}` : ' (no MappedImage of that name)'}; used by ${uses.slice(0, 3).join(', ')}${uses.length > 3 ? `, … ${uses.length - 3} more` : ''}`;
  });
  const fonts = [...new Set(windows.flatMap(({ window }) => (findField(window, 'FONT') ? [findField(window, 'FONT')!.value] : [])))];
  const fileName = file.node.winner!.entryPath.split('/').pop() ?? '';
  const loading = await findLoadingMovies(context, root, fileName);

  const sections: [string, readonly string[]][] = [
    ['Movies whose .apt names it', loading.movies],
    ['Layout callbacks', layoutCallbacks],
    ['Window callbacks (engine functions bound by name; a name the engine lacks binds nothing)', callbacks],
    ['Text (labels resolved through the string tables; bigfs_setStrings changes one)', texts],
    ['Images (MappedImage names; bigfs_readDefinition reads one, its Texture names the file)', imageRows],
    ['Fonts', fonts],
  ];
  const empty = sections.filter(([, items]) => !items.length).map(([title]) => title.replace(/ \(.*$/, '').toLowerCase());

  return [
    `WND layout ${file.heading}: what it connects to.`,
    'How it loads: in BFME II and ROTWK most layouts are gadget templates an APT clip names with _Load (e.g. "Apt/ComboBox.wnd", read below Window/) beside _type; the engine builds the windows and draws them in the clip.',
    ...sections.flatMap(([title, items]) => (items.length ? formatList(title, items, options.paging) : [])),
    ...(loading.total > loading.searched ? [`(searched ${loading.searched} of ${loading.total} movies for its name)`] : []),
    ...(empty.length ? [`None: ${empty.join(', ')}.`] : []),
    ...problems,
  ];
};
