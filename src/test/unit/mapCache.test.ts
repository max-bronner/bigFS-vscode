import * as assert from 'assert';
import { fromCodeUnits } from '../../core/windows1252';
import {
  MAX_MAP_CACHE_BYTES,
  computeMapCacheEntry,
  computeMapFileCrc,
  escapeMapCacheBytes,
  escapeWideText,
  formatMapCacheEntry,
  getMapCacheNames,
  getMapCachePath,
  listMapCachePaths,
  unescapeMapCacheText,
  writeMapCacheEntry,
  type MapCacheEntry,
} from '../../formats/map/mapCache';
import { buildNewMap } from '../../formats/map/mapBuilder';
import { parseMap } from '../../formats/map/mapFile';

const MAP_BYTES = buildNewMap({
  width: 120,
  height: 100,
  border: 10,
  baseTexture: { name: 'GrassTest', width: 4 },
  baseHeight: 160,
  players: 2,
  weather: 0,
  mapName: 'Map:Valley',
  factions: [],
  factionSides: new Map(),
  starts: [
    { name: 'Player_1_Start', x: 250, y: 300.3 },
    { name: 'Player_2_Start', x: 750.5, y: 600 },
  ],
});

const TIME = Date.UTC(2026, 11, 8, 12);

const text = (bytes: Uint8Array): string => fromCodeUnits(bytes);
const bytesOf = (value: string): Uint8Array => Uint8Array.from(value, (char) => char.charCodeAt(0));

const readFields = (record: string): Map<string, string> => new Map([...record.matchAll(/^ {2}(\w+) = (.*?)\r?$/gm)].map((found) => [found[1], found[2]]));

const SHIPPED_CACHE = bytesOf(
  [
    '; FILE: Maps\\MapCache.ini',
    '',
    'MapCache maps_5Cother_5Cother_2Emap',
    '  fileSize = 10',
    '  fileCRC = 20',
    '  timestampLo = -5',
    '  timestampHi = 30',
    '  isOfficial = yes',
    '  isMultiplayer = no',
    '  isScenarioMP = no',
    '  numPlayers = 1',
    '  extentMin = X:0.00 Y:0.00 Z:0.00',
    '  extentMax = X:1000.00 Y:1000.00 Z:0.00',
    '  displayName = _24_00M_00a_00p_00_3A_00O_00t_00h_00e_00r_00',
    'END',
    '',
    '',
    '',
  ].join('\r\n'),
);

const valleyEntry = (overrides: Partial<MapCacheEntry> = {}): MapCacheEntry => ({
  ...computeMapCacheEntry(MAP_BYTES, parseMap(MAP_BYTES), { path: getMapCachePath('Valley'), time: TIME, strings: { name: 'Valley', description: undefined } }),
  ...overrides,
});

suite('Map cache', () => {
  test('the checksum is EA CRC: each byte shifts the sum left one, adds the byte and the bit shifted out (key test)', () => {
    assert.strictEqual(computeMapFileCrc(Uint8Array.from([1, 2, 3])), 11);
    assert.strictEqual(computeMapFileCrc(new Uint8Array(32).fill(1)), 0xffffffff);
    assert.strictEqual(computeMapFileCrc(new Uint8Array(33).fill(1)), 0);
  });

  test('a map\'s record holds its size, checksum, time, starts and extent as the shipped records do (key test)', () => {
    const record = formatMapCacheEntry(valleyEntry());
    const fields = readFields(record);

    assert.ok(record.startsWith('MapCache maps_5Cvalley_5Cvalley_2Emap\r\n'), record);
    assert.ok(record.endsWith('\r\nEND\r\n\r\n'), record);
    assert.deepStrictEqual(Object.fromEntries(fields), {
      fileSize: String(MAP_BYTES.length),
      fileCRC: String(computeMapFileCrc(MAP_BYTES)),
      timestampLo: '-1500340224',
      timestampHi: '31295243',
      isOfficial: 'yes',
      isMultiplayer: 'yes',
      isScenarioMP: 'no',
      numPlayers: '2',
      extentMin: 'X:0.00 Y:0.00 Z:0.00',
      extentMax: 'X:1000.00 Y:800.00 Z:0.00',
      displayName: 'V_00a_00l_00l_00e_00y_00',
      Player_1_Start: 'X:250.00 Y:300.30 Z:0.00',
      Player_2_Start: 'X:750.50 Y:600.00 Z:0.00',
    });
    assert.ok(!record.includes('description'), 'an empty description writes a line');
  });

  test('a map without starts counts one player and is not multiplayer, and a map without a height map fails with a message', () => {
    const bytes = buildNewMap({ width: 60, height: 60, border: 10, baseTexture: { name: 'GrassTest', width: 4 }, baseHeight: 0, players: 0, weather: 0, mapName: '', factions: [], factionSides: new Map() });
    const entry = computeMapCacheEntry(bytes, parseMap(bytes), { path: getMapCachePath('Empty'), time: TIME });

    assert.deepStrictEqual([entry.numPlayers, entry.isMultiplayer, entry.starts.length], [1, false, 0]);
    assert.throws(() => computeMapCacheEntry(bytes, { ...parseMap(bytes), heights: undefined }, { path: 'x', time: TIME }), /no height map/);
  });

  test('the name follows WorldInfo mapName as the shipped records do: none gives labels, a Map: label its map.str text, other text itself', () => {
    assert.deepStrictEqual(getMapCacheNames('', 'map mp fords'), { displayName: '$Map:mapmpfords', description: 'Map:mapmpfords/Desc' });
    assert.deepStrictEqual(getMapCacheNames('Map:Valley', 'Valley', { name: 'Green Valley', description: 'Two hills' }), { displayName: 'Green Valley', description: 'Two hills' });
    assert.deepStrictEqual(getMapCacheNames('Map:Valley', 'Valley'), { displayName: 'Valley', description: '' });
    assert.deepStrictEqual(getMapCacheNames('Barrow Downs', 'cin barrow'), { displayName: 'Barrow Downs', description: 'Map:cinbarrow/Desc' });
  });

  test('a name is escaped by its UTF-16 code units, both halves of a character past U+FFFF kept', () => {
    assert.strictEqual(escapeWideText('Aé\u{1F600}'), 'A_00_E9_00_3D_D8_00_DE');
  });

  test('escaping keeps letters and digits and writes every other byte as _XX, and reads back every byte', () => {
    const every = Uint8Array.from({ length: 256 }, (_, at) => at);

    assert.strictEqual(escapeMapCacheBytes(bytesOf('maps\\a b_2.map')), 'maps_5Ca_20b_5F2_2Emap');
    assert.deepStrictEqual([...unescapeMapCacheText(escapeMapCacheBytes(every))], [...every]);
  });

  test('a new record goes after a copy of the winning cache, every byte of which is kept (key test)', () => {
    const written = writeMapCacheEntry(SHIPPED_CACHE, valleyEntry());

    assert.deepStrictEqual([...written.subarray(0, SHIPPED_CACHE.length)], [...SHIPPED_CACHE]);
    assert.strictEqual(text(written.subarray(SHIPPED_CACHE.length)), formatMapCacheEntry(valleyEntry()));
    assert.deepStrictEqual(listMapCachePaths(written), ['maps\\other\\other.map', 'maps\\valley\\valley.map']);
  });

  test('a map the cache holds already has its record rewritten where it stands, never a second one (key test)', () => {
    const once = writeMapCacheEntry(SHIPPED_CACHE, valleyEntry());
    const twice = writeMapCacheEntry(once, valleyEntry({ fileSize: 99, path: 'maps\\VALLEY\\Valley.map' }));

    assert.deepStrictEqual(listMapCachePaths(twice), ['maps\\other\\other.map', 'maps\\valley\\valley.map']);
    assert.strictEqual(readFields(text(twice).split('MapCache ')[2]).get('fileSize'), '99');
    assert.strictEqual(text(twice).slice(0, SHIPPED_CACHE.length), text(SHIPPED_CACHE));

    const first = writeMapCacheEntry(SHIPPED_CACHE, valleyEntry({ path: 'maps\\other\\other.map' }));

    assert.strictEqual(text(first), text(SHIPPED_CACHE).replace(/^MapCache [\s\S]*$/m,formatMapCacheEntry(valleyEntry({ path: 'maps\\other\\other.map' }))) + '\r\n');
  });

  test('a cache holding a map twice keeps one record, and a new cache opens with the shipped comment', () => {
    const doubled = bytesOf(text(writeMapCacheEntry(SHIPPED_CACHE, valleyEntry())) + formatMapCacheEntry(valleyEntry()));

    assert.deepStrictEqual(listMapCachePaths(writeMapCacheEntry(doubled, valleyEntry())), ['maps\\other\\other.map', 'maps\\valley\\valley.map']);
    assert.ok(text(writeMapCacheEntry(undefined, valleyEntry())).startsWith('; FILE: Maps\\MapCache.ini\r\n'));
  });

  test('a record without END and a cache past the cap fail with a message, not a throw past the save', () => {
    assert.throws(() => writeMapCacheEntry(bytesOf('MapCache maps_5Cx_2Emap\r\n  fileSize = 1\r\n'), valleyEntry()), /without END: maps_5Cx_2Emap/);
    assert.throws(() => listMapCachePaths(new Uint8Array(MAX_MAP_CACHE_BYTES + 1)), /over 16 MB/);
  });
});
