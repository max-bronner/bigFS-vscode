import { findUnencodableCharacters } from '../../core/windows1252';
import { WND_KEYS, WND_LAYOUT_KEYS, WND_STATUS_FLAGS, WND_STYLE_FLAGS, WND_WINDOW_TYPES } from './wndKeys';
import { findField, parseWnd, readDrawItems, splitLabelledItems } from './wndLayout';
import type { WndLayout, WndWindow } from './wndLayout';

export type WndEdit =
  | { action: 'setFields'; window: string; fields: Record<string, string> }
  | { action: 'removeFields'; window: string; keys: string[] }
  | { action: 'moveWindow'; window: string; x: number; y: number; width?: number; height?: number }
  | { action: 'replaceWindow'; window: string; text: string }
  | { action: 'addWindow'; parent?: string; text: string }
  | { action: 'removeWindow'; window: string };

export type WndEditResult = { text: string; notes: string[] } | { problem: string };

const QUOTED_KEYS = new Set(['NAME', 'TEXT', 'TOOLTIPTEXT', 'SYSTEMCALLBACK', 'INPUTCALLBACK', 'TOOLTIPCALLBACK', 'DRAWCALLBACK', 'HEADERTEMPLATE']);

const DEFAULT_RESOLUTION = [800, 600];

const unquote = (value: string) => value.trim().replace(/^"(.*)"$/, '$1');

interface PlacedWindow {
  window: WndWindow;
  name: string;
  parents: WndWindow[];
}

const listWindows = (windows: readonly WndWindow[], parents: WndWindow[] = []): PlacedWindow[] =>
  windows.flatMap((window) => [
    { window, name: unquote(findField(window, 'NAME')?.value ?? ''), parents },
    ...listWindows(window.children, [...parents, window]),
  ]);

const findWindow = (layout: WndLayout, name: string): PlacedWindow | string => {
  const windows = listWindows(layout.windows);
  const wanted = name.trim().replace(/^"(.*)"$/, '$1').toLowerCase();
  const whole = windows.filter((each) => each.name.toLowerCase() === wanted);
  const short = windows.filter((each) => each.name.slice(each.name.indexOf(':') + 1).toLowerCase() === wanted);
  const found = whole.length ? whole : short;
  const names = windows.map((each) => each.name || '(no name)');

  if (found.length === 1) {
    return found[0];
  }
  return found.length
    ? `${found.length} windows are named "${name}"; give the whole name, e.g. ${found[0].name}.`
    : `No window is named "${name}". Windows: ${names.slice(0, 15).join(', ')}${names.length > 15 ? `, … ${names.length - 15} more` : ''}.`;
};

const getIndent = (text: string, offset: number): string => {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;

  return /^[ \t]*/.exec(text.slice(lineStart))![0];
};

const fitIndent = (block: string, indent: string, eol: string): string => {
  const lines = block.replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '').split('\n');
  const common = Math.min(...lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)![0].length));

  return lines.map((line, at) => (at === 0 ? line.slice(common) : line.trim() ? indent + line.slice(common) : '')).join(eol);
};

const readRect = (value: string | undefined) => {
  const items = new Map(value ? splitLabelledItems(value) : []);
  const numbers = (label: string) => (items.get(label) ?? []).map(Number).filter(Number.isFinite);

  return { upperLeft: numbers('UPPERLEFT'), bottomRight: numbers('BOTTOMRIGHT'), resolution: numbers('CREATIONRESOLUTION') };
};

const formatRect = (left: number, top: number, right: number, bottom: number, resolution: number[]) =>
  `UPPERLEFT: ${left} ${top}, BOTTOMRIGHT: ${right} ${bottom}, CREATIONRESOLUTION: ${resolution[0]} ${resolution[1]}`;

const checkValue = (key: string, value: string): string | undefined => {
  if (value.includes(';')) {
    return `The value of ${key} holds a ";", which ends a statement early.`;
  }

  const unencodable = findUnencodableCharacters(value);

  if (unencodable.length) {
    return `The value of ${key} holds ${unencodable.slice(0, 5).map((char) => `"${char}"`).join(', ')}, which a layout written as Windows-1252 cannot hold.`;
  }
  if (QUOTED_KEYS.has(key) && unquote(value).includes('"')) {
    return `The value of ${key} is quoted text and cannot hold a double quote.`;
  }

  const words = (list: readonly string[]) => value.split('+').map((word) => word.trim().toUpperCase()).filter((word) => !list.includes(word));

  switch (key) {
    case 'WINDOWTYPE':
      return WND_WINDOW_TYPES.includes(value.trim().toUpperCase()) ? undefined : `WINDOWTYPE is one of ${WND_WINDOW_TYPES.join(', ')}.`;
    case 'STATUS':
    case 'STYLE': {
      const wrong = words(key === 'STATUS' ? WND_STATUS_FLAGS : WND_STYLE_FLAGS);

      return wrong.length ? `${key} flags are joined by +; ${wrong.join(', ')} ${wrong.length === 1 ? 'is' : 'are'} not among them.` : undefined;
    }
    case 'SCREENRECT': {
      const { upperLeft, bottomRight, resolution } = readRect(value);

      return upperLeft.length === 2 && bottomRight.length === 2 && resolution.length === 2
        ? undefined
        : 'SCREENRECT is written UPPERLEFT: x y, BOTTOMRIGHT: x y, CREATIONRESOLUTION: width height; moveWindow writes it for you.';
    }
  }
  if (key.endsWith('DRAWDATA') && !readDrawItems(value).length) {
    return `${key} is a list of IMAGE: name, COLOR: r g b a, BORDERCOLOR: r g b a items.`;
  }
  return undefined;
};

const formatValue = (key: string, value: string): string => {
  const trimmed = value.trim();

  return QUOTED_KEYS.has(key) && !/^".*"$/.test(trimmed) ? `"${trimmed}"` : trimmed;
};

const removeLeadingBreak = (text: string, start: number): number => {
  let at = start;

  while (at > 0 && (text[at - 1] === ' ' || text[at - 1] === '\t')) {
    at--;
  }
  if (text[at - 1] === '\n') {
    at -= text[at - 2] === '\r' ? 2 : 1;
    return at;
  }
  return start;
};

const replaceSpans = (text: string, spans: { start: number; end: number; text: string }[]): string =>
  [...spans].sort((a, b) => b.start - a.start).reduce((result, span) => result.slice(0, span.start) + span.text + result.slice(span.end), text);

const readOneWindow = (text: string): string | undefined => {
  const parsed = parseWnd(text);

  if (parsed.problems.length) {
    return `The window text does not read: ${parsed.problems[0].message}.`;
  }
  if (parsed.windows.length !== 1 || parsed.fields.length) {
    return `The text must be exactly one WINDOW … END block; it holds ${parsed.windows.length} windows${parsed.fields.length ? ' and layout fields' : ''}.`;
  }
  const unknown = listWindows(parsed.windows)
    .flatMap(({ window }) => window.fields)
    .find((field) => !WND_KEYS.includes(field.key.toUpperCase()) && !field.key.toUpperCase().endsWith('DRAWDATA'));

  if (unknown) {
    return `${unknown.key} is no window key.`;
  }

  const wrong = listWindows(parsed.windows)
    .flatMap(({ window }) => window.fields)
    .map((field) => checkValue(field.key.toUpperCase(), field.value))
    .find(Boolean);

  return wrong;
};

const applyOne = (text: string, edit: WndEdit, eol: string): WndEditResult => {
  const layout = parseWnd(text);
  const notes: string[] = [];

  if (edit.action === 'addWindow') {
    const problem = readOneWindow(edit.text);

    if (problem) {
      return { problem };
    }
    if (!edit.parent) {
      return { text: `${text.replace(/\s*$/, '')}${eol}${fitIndent(edit.text, '', eol)}${eol}`, notes };
    }

    const parent = findWindow(layout, edit.parent);

    if (typeof parent === 'string') {
      return { problem: parent };
    }

    const { window } = parent;
    const last = window.children[window.children.length - 1];

    if (last) {
      const indent = getIndent(text, last.start);

      return { text: replaceSpans(text, [{ start: last.end, end: last.end, text: `${eol}${indent}${fitIndent(edit.text, indent, eol)}` }]), notes };
    }

    const indent = getIndent(text, window.start);
    const inner = `${indent}  `;
    const endAt = window.end - 'END'.length;
    const block = `CHILD${eol}${inner}${fitIndent(edit.text, inner, eol)}${eol}${inner}ENDALLCHILDREN${eol}${indent}`;

    return { text: replaceSpans(text, [{ start: endAt, end: endAt, text: block }]), notes };
  }

  const found = findWindow(layout, edit.window);

  if (typeof found === 'string') {
    return { problem: found };
  }

  const { window } = found;

  switch (edit.action) {
    case 'setFields': {
      const spans: { start: number; end: number; text: string }[] = [];
      const added: string[] = [];

      for (const [rawKey, rawValue] of Object.entries(edit.fields)) {
        const key = rawKey.trim().toUpperCase();

        if (WND_LAYOUT_KEYS.includes(key)) {
          return { problem: `${key} belongs to the layout block, not a window.` };
        }
        if (!WND_KEYS.includes(key)) {
          if (!key.endsWith('DRAWDATA')) {
            return { problem: `${rawKey} is no window key. Keys: ${WND_KEYS.filter((each) => !WND_LAYOUT_KEYS.includes(each)).join(', ')}.` };
          }
          notes.push(`${key} is not among the draw data keys bigFS knows; check that the gadget reads it.`);
        }

        const problem = checkValue(key, String(rawValue));

        if (problem) {
          return { problem };
        }

        const value = formatValue(key, String(rawValue));
        const field = findField(window, key);

        if (field) {
          spans.push({ start: field.start, end: field.end, text: `${text.slice(field.start, field.keyEnd)} = ${value};` });
        } else {
          added.push(`${key} = ${value};`);
        }
      }
      if (added.length) {
        const after = window.fields[window.fields.length - 1];
        const at = after ? after.end : window.start + 'WINDOW'.length;
        const indent = after ? getIndent(text, after.start) : `${getIndent(text, window.start)}  `;

        spans.push({ start: at, end: at, text: added.map((line) => `${eol}${indent}${line}`).join('') });
      }
      return { text: replaceSpans(text, spans), notes };
    }
    case 'removeFields': {
      const keys = edit.keys.map((key) => key.trim().toUpperCase());

      if (keys.some((key) => ['NAME', 'WINDOWTYPE', 'SCREENRECT'].includes(key))) {
        return { problem: 'NAME, WINDOWTYPE and SCREENRECT are what the engine creates a window from; change them instead of removing them.' };
      }

      const missing = keys.filter((key) => !findField(window, key));

      if (missing.length) {
        return { problem: `${found.name} states no ${missing.join(', ')}.` };
      }
      const spans = window.fields
        .filter((field) => keys.includes(field.key.toUpperCase()))
        .map((field) => ({ start: removeLeadingBreak(text, field.start), end: field.end, text: '' }));

      return { text: replaceSpans(text, spans), notes };
    }
    case 'moveWindow': {
      const field = findField(window, 'SCREENRECT');
      const { upperLeft, bottomRight, resolution } = readRect(field?.value);

      if (!field || upperLeft.length !== 2 || bottomRight.length !== 2) {
        return { problem: `${found.name} has no SCREENRECT with UPPERLEFT and BOTTOMRIGHT to move; set one with setFields.` };
      }

      const [left, top] = upperLeft;
      const width = edit.width ?? bottomRight[0] - left;
      const height = edit.height ?? bottomRight[1] - top;

      if (width <= 0 || height <= 0) {
        return { problem: 'width and height must be above 0.' };
      }

      const dx = edit.x - left;
      const dy = edit.y - top;
      const rectResolution = resolution.length === 2 ? resolution : DEFAULT_RESOLUTION;
      const spans = [{ start: field.start, end: field.end, text: `${text.slice(field.start, field.keyEnd)} = ${formatRect(edit.x, edit.y, edit.x + width, edit.y + height, rectResolution)};` }];
      let moved = 0;
      const moveChildren = (children: readonly WndWindow[]) => {
        for (const child of children) {
          const childField = findField(child, 'SCREENRECT');
          const rect = readRect(childField?.value);

          if (childField && rect.upperLeft.length === 2 && rect.bottomRight.length === 2 && (rect.upperLeft[0] !== 0 || rect.upperLeft[1] !== 0)) {
            const [childLeft, childTop] = rect.upperLeft;
            const [childRight, childBottom] = rect.bottomRight;

            spans.push({
              start: childField.start,
              end: childField.end,
              text: `${text.slice(childField.start, childField.keyEnd)} = ${formatRect(childLeft + dx, childTop + dy, childRight + dx, childBottom + dy, rect.resolution.length === 2 ? rect.resolution : rectResolution)};`,
            });
            moved++;
          }
          moveChildren(child.children);
        }
      };

      moveChildren(window.children);
      if (moved) {
        notes.push(`${moved} child ${moved === 1 ? 'window moves' : 'windows move'} with ${found.name} by ${dx} ${dy}.`);
      }
      return { text: replaceSpans(text, spans), notes };
    }
    case 'replaceWindow': {
      const problem = readOneWindow(edit.text);

      if (problem) {
        return { problem };
      }
      return { text: replaceSpans(text, [{ start: window.start, end: window.end, text: fitIndent(edit.text, getIndent(text, window.start), eol) }]), notes };
    }
    case 'removeWindow':
      return { text: replaceSpans(text, [{ start: removeLeadingBreak(text, window.start), end: window.end, text: '' }]), notes };
  }
};

const countProblems = (layout: WndLayout): Map<string, number> => {
  const counts = new Map<string, number>();

  layout.problems.forEach(({ message }) => counts.set(message, (counts.get(message) ?? 0) + 1));
  return counts;
};

export const applyWndEdits = (text: string, edits: readonly WndEdit[]): WndEditResult => {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const held = countProblems(parseWnd(text));
  const notes: string[] = [];
  let result = text;

  for (const [at, edit] of edits.entries()) {
    const applied = applyOne(result, edit, eol);

    if ('problem' in applied) {
      return { problem: `Edit ${at + 1} (${edit.action}): ${applied.problem}` };
    }

    const left = new Map(held);
    const added = parseWnd(applied.text).problems.filter(({ message }) => {
      const count = left.get(message) ?? 0;

      left.set(message, count - 1);
      return count <= 0;
    });

    if (added.length) {
      return { problem: `Edit ${at + 1} (${edit.action}) would leave a layout the engine's reader cannot read: ${added[0].message}.` };
    }
    result = applied.text;
    notes.push(...applied.notes);
  }

  const names = listWindows(parseWnd(result).windows).map(({ name }) => name.toLowerCase()).filter(Boolean);
  const twice = [...new Set(names.filter((name, at) => names.indexOf(name) !== at))];

  if (twice.length) {
    notes.push(`Two windows share a name (${twice.slice(0, 5).join(', ')}): the game finds a window by its name, so only one of them answers.`);
  }
  return { text: result, notes };
};
