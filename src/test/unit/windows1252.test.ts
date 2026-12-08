import * as assert from 'assert';
import {
  decodeIniText,
  decodeWindows1252,
  encodeIniText,
  encodeWindows1252,
  matchDocumentEncoding,
} from '../../core/windows1252';

suite('Windows-1252', () => {
  test('bytes 0x80-0x9F decode to the characters the encoding gives them', () => {
    assert.strictEqual(
      decodeWindows1252(Uint8Array.of(0x80, 0x92, 0x93)),
      '€’“',
    );
    assert.strictEqual(decodeWindows1252(Uint8Array.of(0x81)), '\u0081');
    assert.strictEqual(decodeWindows1252(Uint8Array.of(0x41, 0xe9)), 'Aé');
  });

  test('every byte survives a round trip', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);

    assert.deepStrictEqual(encodeWindows1252(decodeWindows1252(bytes)), bytes);
  });

  test('plain ASCII longer than a decoding chunk keeps every character, control bytes included', () => {
    const bytes = Uint8Array.from(
      { length: 0x8000 * 2 + 5 },
      (_, index) => index % 128,
    );
    const expected = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

    assert.strictEqual(decodeWindows1252(bytes), expected);
  });

  test('one high byte after a long ASCII run still decodes through the table', () => {
    const bytes = new Uint8Array(0x8000 + 2).fill(0x61);

    bytes[bytes.length - 1] = 0x92;

    assert.strictEqual(
      decodeWindows1252(bytes),
      `${'a'.repeat(0x8000 + 1)}’`,
    );
  });

  test('a character the encoding lacks throws, or takes the replacement', () => {
    assert.throws(() => encodeWindows1252('日'), /Windows-1252/);
    assert.deepStrictEqual(
      encodeWindows1252('a日', 0x3f),
      Uint8Array.of(0x61, 0x3f),
    );
  });

  test('INI text gives its bytes back whether it was read as Windows-1252 or as ISO-8859-1', () => {
    const bytes = Buffer.from([0x41, 0x92, 0x80, 0x81, 0x9f, 0xe9, 0x0d, 0x0a]);

    assert.deepStrictEqual(Buffer.from(encodeIniText(decodeIniText(bytes))), bytes);
    assert.deepStrictEqual(Buffer.from(encodeIniText(bytes.toString('latin1'))), bytes);
    assert.deepStrictEqual(Buffer.from(encodeIniText('a日')), Buffer.from([0x61, 0x3f]));
  });

  test('bytes 0x80-0x9F are spelled the way a document of each encoding holds them', () => {
    const bytes = Buffer.from([0x41, 0x92, 0x80, 0x81, 0xe9]);
    const asWindows1252 = decodeIniText(bytes);
    const asLatin1 = bytes.toString('latin1');

    assert.strictEqual(matchDocumentEncoding(asWindows1252, 'iso88591'), asLatin1);
    assert.strictEqual(matchDocumentEncoding(asLatin1, 'iso88591'), asLatin1);
    assert.strictEqual(matchDocumentEncoding(asLatin1, 'windows1252'), asWindows1252);
    assert.strictEqual(matchDocumentEncoding(asWindows1252, 'utf8'), asWindows1252);
  });
});
