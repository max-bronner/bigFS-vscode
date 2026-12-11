import { describeError } from '../../core/errors';
import { decodeWindows1252 } from '../../core/windows1252';
import { parseDat } from '../../formats/apt/aptGeometry';
import type { DatLocation } from '../../formats/apt/aptGeometry';
import { parseAptMovie, parseConst } from '../../formats/apt/aptMovie';
import type { AptMovie, ConstFile, FrameItem } from '../../formats/apt/aptMovie';
import { getTextKey } from '../../formats/apt/aptText';
import { getImageTextures } from '../../formats/apt/aptTextureUses';
import { readAptConnections } from '../../formats/apt/readAptConnections';
import { printMovieFiles } from '../../formats/apt/text/movieText';
import { BACKDROP_CALL } from '../../game/apt/engineImages';
import { findExternSuggestion, findImageSuggestion } from '../../game/apt/engineSuggestions';
import { PARAMETER_RULES } from '../../game/apt/iniSuggestionRules';
import { FIXED_PARAMETER_RULES } from '../../game/apt/fixedSuggestionRules';
import { findGameNode, indexByName } from '../../game/install/gameView';
import type { GameViewNode } from '../archives/gameViewModel';
import { AgentToolError } from './agentTool';
import type { AgentToolContext } from './agentTool';
import { findMovieFiles } from './findMovieFiles';
import type { MovieFiles } from './findMovieFiles';
import { formatList, formatMoreLine } from './formatToolResult';
import type { Paging } from './formatToolResult';
import type { ToolFolder } from './resolveToolFolder';

export type AptView = 'summary' | 'connections' | 'text';

export interface AptDescribeOptions {
  view: AptView;
  isFull: boolean;
  paging: Paging;
  section?: string;
  lineLimit?: number;
}

const MAX_IMPORTED_MOVIES = 12;

const TEXT_LINES = 200;
const MAX_TEXT_LINES = 1000;

interface ReadMovie {
  files: MovieFiles;
  apt: Uint8Array;
  constBytes: Uint8Array;
  constFile: ConstFile;
  movie: AptMovie;
  dat: Map<number, DatLocation>;
  hasDat: boolean;
}

const readMovie = async (context: AgentToolContext, files: MovieFiles): Promise<ReadMovie> => {
  if (!files.constFile) {
    throw new AgentToolError(`${files.stem}.apt has no ${files.name}.const beside it, which holds its entry point; the game cannot load it.`);
  }

  const [apt, constBytes, datBytes] = await Promise.all([
    context.readGameFile(files.apt.winner!.ref),
    context.readGameFile(files.constFile.winner!.ref),
    files.dat ? context.readGameFile(files.dat.winner!.ref) : undefined,
  ]);

  if (!apt || !constBytes) {
    throw new AgentToolError(`${files.stem}.apt or .const could not be read.`);
  }
  try {
    const constFile = parseConst(constBytes);
    let dat = new Map<number, DatLocation>();

    try {
      dat = datBytes ? parseDat(decodeWindows1252(datBytes)) : dat;
    } catch {
    }
    return { files, apt, constBytes, constFile, movie: parseAptMovie(apt, constFile.movieOffset), dat, hasDat: !!datBytes };
  } catch (error) {
    throw new AgentToolError(`${files.stem}.apt does not read as an APT movie: ${describeError(error)}`);
  }
};

const formatPoint = ([x, y]: [number, number]) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;

const besideMovie = (files: MovieFiles, path: string) => (files.folder ? `${files.folder}/${path}` : path);

const resolveText = (context: AgentToolContext, folder: ToolFolder, text: string): string => {
  const key = getTextKey(text);

  if (!key) {
    return `"${text}"`;
  }

  const name = key.slice(1);
  const found = context.index.findString(`APT:${name}`, folder.from) ?? context.index.findString(name, folder.from);

  return found ? `${text} → ${found.label} "${found.text.length > 60 ? `${found.text.slice(0, 60)}…` : found.text}"` : `${text} → MISSING (no APT:${name} or ${name} in the string tables)`;
};

const describeSummary = (context: AgentToolContext, folder: ToolFolder, root: GameViewNode, read: ReadMovie, options: AptDescribeOptions): string[] => {
  const { files, movie, apt } = read;
  const counts = new Map<string, number>();

  movie.characters.forEach((character) => character && counts.set(character.type, (counts.get(character.type) ?? 0) + 1));

  const texts = movie.characters.flatMap((character) =>
    character?.type === 'editText' ? [`#${character.id}${character.text ? ` text ${resolveText(context, folder, character.text)}` : ''}${character.variable ? ` var "${character.variable}"` : ''}`] : [],
  );
  const firstPlacements = new Map<number, { frame: number; item: Extract<FrameItem, { type: 'placeObject' }> }>();

  movie.frames.forEach(({ items }, frame) =>
    items.forEach((item) => item.type === 'placeObject' && item.character !== undefined && !firstPlacements.has(item.depth) && firstPlacements.set(item.depth, { frame, item })),
  );

  const placements = [...firstPlacements].sort(([a], [b]) => a - b).map(([depth, { frame, item }]) => {
    const character = movie.characters[item.character!];

    return `depth ${depth}: #${item.character} ${character?.type ?? 'missing'}${item.name ? ` "${item.name}"` : ''}${item.translate ? ` at ${formatPoint(item.translate)}` : ''} (frame ${frame})`;
  });
  const labels = movie.frames.flatMap(({ items }, frame) => items.flatMap((item) => (item.type === 'frameLabel' ? [`${item.label} (frame ${frame})`] : [])));
  const buttons = movie.characters.flatMap((character) =>
    character?.type === 'button'
      ? [`#${character.id}: ${character.records.map((record, at) => `record ${at} shows #${record.character}${(record.flags & 0xf) === 0x8 ? ' (hit area, never drawn)' : ''}`).join('; ')}`]
      : [],
  );
  const textures = [...new Set(getImageTextures(files.name, movie.characters, read.dat).values())].map((path) => besideMovie(files, path));

  return [
    `APT movie ${files.stem}.apt, ${apt.length} bytes, with ${files.name}.const${read.hasDat ? `, ${files.name}.dat` : ' (no .dat: its images draw nothing)'} and ${files.geometry.length} geometry files in ${files.name}_geometry/.`,
    `Screen ${movie.record.screenWidth}×${movie.record.screenHeight}, ${movie.frames.length} root frames, ${movie.characters.length} characters (${[...counts].map(([type, count]) => `${count} ${type}`).join(', ')}).`,
    ...formatList('Root frame labels', labels, options.paging),
    ...formatList('Root placements (depth: #character type "instance name" at x,y, first frame); setPlacement takes timeline 0, frame, depth', placements, options.paging),
    ...formatList('Edit texts (setText takes the id; $KEY → the string it shows)', texts, options.paging),
    ...(options.isFull || buttons.length <= options.paging.limit ? formatList('Buttons (setButtonRecord takes the id and record)', buttons, options.paging) : [`Buttons: ${buttons.length} (detail=full lists them).`]),
    ...formatList('Exports (names other movies import)', movie.exports.map(({ name, character }) => `${name} = #${character} ${movie.characters[character]?.type ?? 'missing'}`), options.paging),
    ...formatList('Imports (fill a placeholder id from another movie)', movie.imports.map(({ movie: from, name, character }) => `#${character} = ${from}.${name}`), options.paging),
    ...formatList('Textures its .dat names', textures.map((path) => `${path}${findGameNode(root, path)?.winner ? '' : ' (missing)'}`), options.paging),
    'More: view=connections (text keys, images, engine calls, surfaces, layouts, gotos), view=text (the text form bigfs_editApt textEdits replace in; section="character 12").',
  ];
};

const describeConnections = async (context: AgentToolContext, folder: ToolFolder, root: GameViewNode, read: ReadMovie, options: AptDescribeOptions): Promise<string[]> => {
  const { files, movie, apt, constFile } = read;
  const connections = readAptConnections(apt, movie, constFile.items);
  const findByName = (() => {
    let byName: Map<string, GameViewNode> | undefined;

    return (name: string) => (byName ??= indexByName(root)).get(name.toLowerCase());
  })();
  const isThere = (path: string) => !!findGameNode(root, path)?.winner;
  const textures = [...getImageTextures(files.name, movie.characters, read.dat)].map(([id, path]) => `#${id} → ${besideMovie(files, path)}${isThere(besideMovie(files, path)) ? '' : ' (missing)'}`);
  const imagesWithoutLine = movie.characters.filter((character) => character?.type === 'image' && !read.dat.has(character.texture)).map(({ id }) => `#${id}`);

  const exportsOf = new Map<string, Set<string> | undefined>();

  for (const name of [...new Set(movie.imports.map(({ movie: from }) => from.toLowerCase()))].slice(0, MAX_IMPORTED_MOVIES)) {
    const other = findMovieFiles(root, name);

    try {
      exportsOf.set(name, other ? new Set((await readMovie(context, other)).movie.exports.map((entry) => entry.name.toLowerCase())) : undefined);
    } catch {
      exportsOf.set(name, undefined);
    }
  }

  const imports = movie.imports.map(({ movie: from, name, character }) => {
    const exported = exportsOf.get(from.toLowerCase());
    const state = !exportsOf.has(from.toLowerCase()) ? 'not checked' : !exported ? `movie ${from} missing` : exported.has(name.toLowerCase()) ? 'found' : `${from} exports no ${name}`;

    return `#${character} = ${from}.${name} (${state})`;
  });
  const labels = connections.labels.map((label) => {
    const found = context.index.findString(label, folder.from);

    return `${label}${found ? '' : ' (MISSING)'}`;
  });
  const knownCommand = (command: string) =>
    `FSCommand:${command}`.toLowerCase() === BACKDROP_CALL.toLowerCase()
      ? ' (shows the shell background)'
      : /(^|::)playsound$/i.test(command)
        ? ' (plays an audio event)'
        : '';
  const externs = connections.externs.map((name) => {
    const rule = findExternSuggestion(name);

    return `${name}${rule ? ` (Engine panel knows its values: ${rule.basis})` : ''}`;
  });
  const functions = connections.functions.map((name) => {
    const rule = [...PARAMETER_RULES, ...FIXED_PARAMETER_RULES].find((each) => each.call.test(name));

    return `${name}${rule ? ' (the engine calls it; the Engine panel knows its parameter values)' : ''}`;
  });
  const surfaces = [...connections.surfaces].map(([variable, values]) => {
    const resolved = values.map((value) => {
      if (variable === '_Load' && /\.wnd$/i.test(value)) {
        const found = findGameNode(root, `window/${value}`)?.winner ?? findByName(value.split(/[\\/]/).pop() ?? value)?.winner;

        return `${value}${found ? ` → ${found.entryPath}` : ' (missing)'}`;
      }
      if (variable === '_RenderObj') {
        return `${value}${findByName(`${value}.w3d`) ? '' : ' (no such model)'}`;
      }
      if (variable === '_imageName' || variable === '_imageMap') {
        const isMapped = context.index.findDefinitions('MappedImage', value, folder.from).length > 0;

        return `${value}${isMapped ? ' (MappedImage)' : findImageSuggestion(value) ? '' : ' (no MappedImage of that name)'}`;
      }
      return value;
    });

    return `${variable} = ${resolved.join(', ')}`;
  });
  const layouts = connections.layouts.map((layout) => {
    const found = findGameNode(root, `window/${layout.replace(/\\/g, '/')}`)?.winner ?? findByName(layout.split(/[\\/]/).pop() ?? layout)?.winner;

    return `${layout}${found ? ` → ${found.entryPath}` : ' (missing)'}`;
  });
  const movies = connections.movies.map((name) => `${name}${findMovieFiles(root, name.split(/[\\/]/).pop() ?? name) ? '' : ' (missing)'}`);
  const frameLabels = connections.frameLabels.map(({ timeline, frame, label }) => `${label} (timeline ${timeline === 0 ? 'movie' : `#${timeline}`}, frame ${frame})`);
  const jumps = connections.jumps.map(({ target, call, label }) => `${target ? `${target}.` : ''}${call}("${label}")`);

  const sections: [string, readonly string[]][] = [
    ['Game text keys ($KEY shows APT:KEY, else KEY; bigfs_lookupString reads one, bigfs_setStrings changes it)', connections.textKeys.map((key) => resolveText(context, folder, key))],
    ['Whole labels it names', labels],
    ['Images (#image → texture file from the .dat; bigfs_describeAsset kind=texture reads one)', textures],
    ['Imports (from other movies\' exports)', imports],
    ['Fonts (by name; the game draws them with its own font files)', connections.fonts],
    ['GameCode calls (into the engine)', connections.gameCodes],
    ['FSCommands (into the engine)', connections.commands.map((command) => `${command}${knownCommand(command)}`)],
    ['Externs it reads (the engine answers)', externs],
    ['Functions it defines (the engine may call them by name)', functions],
    ['Engine surfaces its clips declare (_type, _Load template, _RenderObj model, image)', surfaces],
    ['Window layouts it names (gadget templates, Window/<path>)', layouts],
    ['Movies it loads', movies],
    ['Frame labels of every timeline', frameLabels],
    ['Gotos its scripts make (clip path as written)', jumps],
  ];
  const empty = sections.filter(([, items]) => !items.length).map(([title]) => title.replace(/ \(.*$/, '').toLowerCase());

  return [
    `APT movie ${files.stem}.apt: what it connects to.`,
    `Files: the game reads ${files.name}.const (entry point and constants), ${files.name}.dat (texture of each image) and ${files.name}_geometry/<n>.ru (one shape each) from the movie's folder, and textures art/textures/apt_${files.name.toLowerCase()}_<n>.tga below it.`,
    ...sections.flatMap(([title, items]) => (items.length ? formatList(title, items, options.paging) : [])),
    ...(imagesWithoutLine.length ? [`Images with no .dat line, which draw nothing: ${imagesWithoutLine.join(', ')}.`] : []),
    ...(empty.length ? [`None: ${empty.join(', ')}.`] : []),
    `Read from ${connections.blocks} scripts${connections.unreadBlocks ? `, ${connections.unreadBlocks} only as a listing` : ''}; a name a script builds at run time is not seen.`,
  ];
};

const findSection = (lines: readonly string[], section: string): [number, number] | undefined => {
  const wanted = section.trim().toLowerCase().replace(/\s+/g, ' ');
  const character = /^(?:character )?#?(\d+)$/.exec(wanted);
  const isStart = (line: string) =>
    character ? line.startsWith(`character ${character[1]} `) : wanted === 'const' ? line === 'const' : wanted.startsWith('import') ? line.startsWith('import ') : wanted.startsWith('export') ? line.startsWith('export ') : false;
  const start = lines.findIndex(isStart);

  if (start < 0) {
    return undefined;
  }

  let end = start + 1;

  while (end < lines.length && (lines[end].startsWith(' ') || (!character && wanted !== 'const' && isStart(lines[end])))) {
    end++;
  }
  return [start, end];
};

const describeText = (read: ReadMovie, options: AptDescribeOptions): string[] => {
  const text = printMovieFiles(read.apt, read.constBytes, read.files.name);
  const lines = text.split('\n');
  const range = options.section ? findSection(lines, options.section) : [0, lines.length];

  if (!range) {
    throw new AgentToolError(`The text form has no section "${options.section}"; give "character <id>", "const", "imports" or "exports".`);
  }

  const limit = Math.min(options.lineLimit ?? TEXT_LINES, MAX_TEXT_LINES);
  const from = range[0] + options.paging.offset;
  const to = Math.min(range[1], from + limit);

  const more = formatMoreLine(to - range[0], range[1] - range[0], 'Page with offset (lines), or give section.');

  return [
    `Text form of ${read.files.stem}.apt (docs: bigfs_getGuide topic=ui-wnd-apt reference=apt-format), lines ${from + 1}-${to} of ${lines.length}. Copy lines exactly into bigfs_editApt textEdits.old:`,
    ...lines.slice(from, to),
    ...(more ? [more] : []),
  ];
};

export const describeAptMovie = async (context: AgentToolContext, folder: ToolFolder, root: GameViewNode, name: string, options: AptDescribeOptions): Promise<string[]> => {
  const files = findMovieFiles(root, name);

  if (!files) {
    throw new AgentToolError(`No APT movie "${name}" in this load order. bigfs_listGameFiles path="*.apt" lists the movies.`);
  }

  const read = await readMovie(context, files);

  switch (options.view) {
    case 'connections':
      return describeConnections(context, folder, root, read, options);
    case 'text':
      return describeText(read, options);
    case 'summary':
      return describeSummary(context, folder, root, read, options);
  }
};
