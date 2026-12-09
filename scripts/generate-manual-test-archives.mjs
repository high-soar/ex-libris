#!/usr/bin/env node
/**
 * 手動実機検証用サンプルアーカイブ（test/fixtures/manual/）の決定論的生成スクリプト。
 *
 * Usage:
 *   node scripts/generate-manual-test-archives.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";

function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = buildCrc32Table();

/**
 * CRC-32 を算出する
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function computeCrc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(computeCrc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

/**
 * 左右 2 色（中央白境界線付き）の 8bit RGBA PNG を決定論的に生成する
 * @param {readonly [number, number, number, number]} leftRgba
 * @param {readonly [number, number, number, number]} rightRgba
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
export function createSplitSamplePng(leftRgba, rightRgba, width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const row = Buffer.alloc(stride);
  row[0] = 0; // filter none
  const mid = Math.floor(width / 2);
  const seamHalf = Math.min(8, Math.floor(width / 20));
  const isTwoTone =
    leftRgba[0] !== rightRgba[0] ||
    leftRgba[1] !== rightRgba[1] ||
    leftRgba[2] !== rightRgba[2] ||
    leftRgba[3] !== rightRgba[3];

  for (let x = 0; x < width; x += 1) {
    const off = 1 + x * 4;
    let color = x < mid ? leftRgba : rightRgba;
    if (isTwoTone && Math.abs(x - mid) < seamHalf) {
      color = [255, 255, 255, 255];
    }
    row[off] = color[0];
    row[off + 1] = color[1];
    row[off + 2] = color[2];
    row[off + 3] = color[3];
  }

  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    row.copy(raw, y * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Store 圧縮（UTF-8 フラグ付き）で ZIP/CBZ バイト列を組み立てる
 * @param {readonly { name: string; data: Uint8Array }[]} entries
 * @returns {Buffer}
 */
export function buildDeterministicStoreZip(entries) {
  /** @type {Buffer[]} */
  const locals = [];
  /** @type {Buffer[]} */
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.data);
    const crc = computeCrc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8); // Store
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    locals.push(localHeader, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centrals.push(central, nameBytes);
    offset += localHeader.length + nameBytes.length + data.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

/**
 * CP932(Shift_JIS)およびZIP64構造でZIP/CBZバイト列を組み立てる
 * @param {readonly { name: string | Uint8Array; data: Uint8Array; flags?: number; compressionMethod?: 0 | 8 }[]} entries
 * @returns {Buffer}
 */
export function buildDeterministicCp932Zip64(entries) {
  /** @type {Buffer[]} */
  const locals = [];
  /** @type {Buffer[]} */
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes =
      typeof entry.name === "string"
        ? Buffer.from(entry.name, "utf8")
        : Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const compressionMethod = entry.compressionMethod === 8 ? 8 : 0;
    const compressed =
      compressionMethod === 8 ? zlib.deflateRawSync(data, { level: 9 }) : data;
    const flags =
      entry.flags !== undefined
        ? entry.flags
        : typeof entry.name === "string"
          ? 0x0800
          : 0;
    const crc = computeCrc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    locals.push(localHeader, nameBytes, compressed);

    const zip64Extra = Buffer.alloc(28);
    zip64Extra.writeUInt16LE(0x0001, 0);
    zip64Extra.writeUInt16LE(24, 2);
    zip64Extra.writeBigUInt64LE(BigInt(data.length), 4);
    zip64Extra.writeBigUInt64LE(BigInt(compressed.length), 12);
    zip64Extra.writeBigUInt64LE(BigInt(offset), 20);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(45, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(compressionMethod, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(0xffffffff, 20);
    central.writeUInt32LE(0xffffffff, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(zip64Extra.length, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(0xffffffff, 42);

    centrals.push(central, nameBytes, zip64Extra);
    offset += localHeader.length + nameBytes.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const cdOffset = offset;
  const zip64EocdOffset = cdOffset + centralBuf.length;

  const z64Eocd = Buffer.alloc(56);
  z64Eocd.writeUInt32LE(0x06064b50, 0);
  z64Eocd.writeBigUInt64LE(44n, 4);
  z64Eocd.writeUInt16LE(0x032d, 12);
  z64Eocd.writeUInt16LE(45, 14);
  z64Eocd.writeUInt32LE(0, 16);
  z64Eocd.writeUInt32LE(0, 20);
  z64Eocd.writeBigUInt64LE(BigInt(entries.length), 24);
  z64Eocd.writeBigUInt64LE(BigInt(entries.length), 32);
  z64Eocd.writeBigUInt64LE(BigInt(centralBuf.length), 40);
  z64Eocd.writeBigUInt64LE(BigInt(cdOffset), 48);

  const z64Locator = Buffer.alloc(20);
  z64Locator.writeUInt32LE(0x07064b50, 0);
  z64Locator.writeUInt32LE(0, 4);
  z64Locator.writeBigUInt64LE(BigInt(zip64EocdOffset), 8);
  z64Locator.writeUInt32LE(1, 16);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0xffff, 4);
  eocd.writeUInt16LE(0xffff, 6);
  eocd.writeUInt16LE(0xffff, 8);
  eocd.writeUInt16LE(0xffff, 10);
  eocd.writeUInt32LE(0xffffffff, 12);
  eocd.writeUInt32LE(0xffffffff, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, z64Eocd, z64Locator, eocd]);
}

/**
 * HO-05 実機検証用: CP932(GPBF Bit11=0)・__MACOSX除外・物理逆順・ZIP64飽和構造の 4 ページ CBZ を生成する
 * @returns {Buffer}
 */
export function buildHo05Cp932Zip64TestArchive() {
  const red = /** @type {const} */ ([239, 68, 68, 255]);
  const yellow = /** @type {const} */ ([234, 179, 8, 255]);
  const green = /** @type {const} */ ([16, 185, 129, 255]);
  const blue = /** @type {const} */ ([37, 99, 235, 255]);

  // Shift_JIS (CP932, Bit 11 = 0) バイト列: 第(91 e6), 話(98 62), ①(87 40), 特(93 c1), 典(93 54)
  const ep10Name = Buffer.from([
    0x91, 0xe6, 0x31, 0x30, 0x98, 0x62, 0x2f, 0x30, 0x31, 0x30, 0x2e, 0x70,
    0x6e, 0x67,
  ]); // "第10話/010.png"
  const ep2Name = Buffer.from([
    0x91, 0xe6, 0x32, 0x98, 0x62, 0x2f, 0x30, 0x30, 0x32, 0x2e, 0x70, 0x6e,
    0x67,
  ]); // "第2話/002.png"
  const ep1BonusName = Buffer.from([
    0x91, 0xe6, 0x31, 0x98, 0x62, 0x2f, 0x87, 0x40, 0x93, 0xc1, 0x93, 0x54,
    0x2e, 0x70, 0x6e, 0x67,
  ]); // "第1話/①特典.png"
  const ep1Name = Buffer.from([
    0x91, 0xe6, 0x31, 0x98, 0x62, 0x2f, 0x30, 0x30, 0x31, 0x2e, 0x70, 0x6e,
    0x67,
  ]); // "第1話/001.png"

  return buildDeterministicCp932Zip64([
    {
      name: Buffer.from("__MACOSX/._001.png", "ascii"),
      data: Buffer.from([0xde, 0xad, 0xbe, 0xef]),
      flags: 0,
      compressionMethod: 0,
    },
    {
      name: ep10Name,
      data: createSeekColoredPagePng(4, 4, blue, blue, 600, 900),
      flags: 0,
      compressionMethod: 8,
    },
    {
      name: ep2Name,
      data: createSeekColoredPagePng(3, 4, green, green, 600, 900),
      flags: 0,
      compressionMethod: 0,
    },
    {
      name: ep1BonusName,
      data: createSeekColoredPagePng(2, 4, yellow, yellow, 600, 900),
      flags: 0,
      compressionMethod: 8,
    },
    {
      name: ep1Name,
      data: createSeekColoredPagePng(1, 4, red, red, 600, 900),
      flags: 0,
      compressionMethod: 0,
    },
  ]);
}

/**
 * HO-07 実機検証用: MAX_TEXTURE_SIZE（4096/8192/16384）超過画像を含む 6 ページ CBZ を生成する
 * @returns {Buffer}
 */
export function buildHo07MaxTextureTestArchive() {
  const blue = [30, 80, 200, 255];
  const green = [30, 180, 90, 255];
  const purple = [160, 60, 200, 255];
  const red = [230, 40, 40, 255];
  const cyan = [40, 210, 230, 255];
  const gold = [245, 165, 25, 255];
  const magenta = [225, 45, 185, 255];
  const teal = [20, 140, 140, 255];

  return buildDeterministicStoreZip([
    { name: "001.png", data: createSplitSamplePng(blue, blue, 600, 900) },
    { name: "002.png", data: createSplitSamplePng(green, green, 600, 900) },
    { name: "003.png", data: createSplitSamplePng(purple, purple, 600, 900) },
    {
      name: "004_over8192.png",
      data: createSplitSamplePng(red, cyan, 8448, 256),
    },
    {
      name: "005_over16384.png",
      data: createSplitSamplePng(gold, magenta, 16640, 256),
    },
    { name: "006.png", data: createSplitSamplePng(teal, teal, 600, 900) },
  ]);
}

function createBlankRgbaRaw(width, height) {
  const stride = 1 + width * 4;
  return Buffer.alloc(stride * height);
}

function fillRgbaRect(raw, width, height, x0, y0, x1, y1, rgba) {
  const startX = Math.max(0, Math.floor(x0));
  const endX = Math.min(width, Math.floor(x1));
  const startY = Math.max(0, Math.floor(y0));
  const endY = Math.min(height, Math.floor(y1));
  if (startX >= endX || startY >= endY) {
    return;
  }
  const stride = 1 + width * 4;
  for (let y = startY; y < endY; y += 1) {
    const rowBase = y * stride;
    for (let x = startX; x < endX; x += 1) {
      const off = rowBase + 1 + x * 4;
      raw[off] = rgba[0];
      raw[off + 1] = rgba[1];
      raw[off + 2] = rgba[2];
      raw[off + 3] = rgba[3];
    }
  }
}

function encodeRgbaRawToPng(width, height, raw) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * 自炊画質補正テストラボ（4象限パターン）PNG を決定論的に生成する
 * - 左上: 黄ばみ紙色 rgba(235, 228, 212, 255) + 濃インク細帯
 * - 右上: 裏写り暗灰 rgba(42, 42, 42, 255) + 暗部階調帯
 * - 左下: 薄墨グレー rgba(128, 128, 128, 255) + 中間調階調帯
 * - 右下: 鋭い階段エッジ / 細線パターン (80 / 180)
 * @param {number} [width]
 * @param {number} [height]
 * @returns {Buffer}
 */
export function createShaderLabPng(width = 600, height = 900) {
  const raw = createBlankRgbaRaw(width, height);
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);

  // 左上: 黄ばみ紙色
  const yellowPaper = [235, 228, 212, 255];
  const inkDark = [32, 32, 32, 255];
  const subtleStain = [214, 206, 188, 255];
  fillRgbaRect(raw, width, height, 0, 0, midX, midY, yellowPaper);
  fillRgbaRect(
    raw,
    width,
    height,
    Math.floor(midX * 0.15),
    Math.floor(midY * 0.22),
    Math.floor(midX * 0.85),
    Math.floor(midY * 0.26),
    inkDark,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    Math.floor(midX * 0.15),
    Math.floor(midY * 0.34),
    Math.floor(midX * 0.72),
    Math.floor(midY * 0.38),
    inkDark,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    Math.floor(midX * 0.15),
    Math.floor(midY * 0.72),
    Math.floor(midX * 0.85),
    Math.floor(midY * 0.82),
    subtleStain,
  );

  // 右上: 裏写り暗灰
  const bleedDark = [42, 42, 42, 255];
  const nearBlack = [16, 16, 16, 255];
  const darkMid = [72, 72, 72, 255];
  const lightRef = [220, 220, 220, 255];
  fillRgbaRect(raw, width, height, midX, 0, width, midY, bleedDark);
  fillRgbaRect(
    raw,
    width,
    height,
    midX + Math.floor((width - midX) * 0.15),
    Math.floor(midY * 0.2),
    midX + Math.floor((width - midX) * 0.85),
    Math.floor(midY * 0.28),
    nearBlack,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    midX + Math.floor((width - midX) * 0.15),
    Math.floor(midY * 0.36),
    midX + Math.floor((width - midX) * 0.85),
    Math.floor(midY * 0.44),
    darkMid,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    midX + Math.floor((width - midX) * 0.15),
    Math.floor(midY * 0.72),
    midX + Math.floor((width - midX) * 0.85),
    Math.floor(midY * 0.8),
    lightRef,
  );

  // 左下: 薄墨グレー (ガンマ確認)
  const thinInk = [128, 128, 128, 255];
  const lighterInk = [176, 176, 176, 255];
  const darkerInk = [84, 84, 84, 255];
  fillRgbaRect(raw, width, height, 0, midY, midX, height, thinInk);
  fillRgbaRect(
    raw,
    width,
    height,
    Math.floor(midX * 0.15),
    midY + Math.floor((height - midY) * 0.16),
    Math.floor(midX * 0.85),
    midY + Math.floor((height - midY) * 0.26),
    lighterInk,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    Math.floor(midX * 0.15),
    midY + Math.floor((height - midY) * 0.72),
    Math.floor(midX * 0.85),
    midY + Math.floor((height - midY) * 0.82),
    darkerInk,
  );

  // 右下: 鋭い階段エッジ / 細線パターン (80 / 180)
  const edgeLow = [80, 80, 80, 255];
  const edgeHigh = [180, 180, 180, 255];
  const rightMidX = midX + Math.floor((width - midX) / 2);
  const rightMidY = midY + Math.floor((height - midY) / 2);
  fillRgbaRect(raw, width, height, midX, midY, rightMidX, rightMidY, edgeLow);
  fillRgbaRect(raw, width, height, rightMidX, midY, width, rightMidY, edgeHigh);
  fillRgbaRect(raw, width, height, midX, rightMidY, width, height, edgeLow);
  for (let x = midX + 8; x < width - 8; x += 12) {
    fillRgbaRect(
      raw,
      width,
      height,
      x,
      rightMidY + 12,
      x + 6,
      rightMidY + Math.floor((height - rightMidY) * 0.48),
      edgeHigh,
    );
  }
  const checkerStartY = rightMidY + Math.floor((height - rightMidY) * 0.54);
  for (let y = checkerStartY; y < height - 12; y += 8) {
    const rowShift = Math.floor((y - checkerStartY) / 8) % 2;
    for (let x = midX + 8 + rowShift * 8; x < width - 8; x += 16) {
      fillRgbaRect(raw, width, height, x, y, x + 8, y + 8, edgeHigh);
    }
  }

  // 中央十字区切り線
  const divider = [20, 20, 20, 255];
  fillRgbaRect(raw, width, height, midX - 2, 0, midX + 2, height, divider);
  fillRgbaRect(raw, width, height, 0, midY - 2, width, midY + 2, divider);

  return encodeRgbaRawToPng(width, height, raw);
}

function createYellowPaperPng(width = 600, height = 900) {
  const raw = createBlankRgbaRaw(width, height);
  fillRgbaRect(raw, width, height, 0, 0, width, height, [235, 228, 212, 255]);
  // 裏写り薄いテキスト模擬帯
  for (let y = 120; y < 340; y += 36) {
    fillRgbaRect(raw, width, height, 70, y, 530, y + 14, [202, 194, 178, 255]);
  }
  // 濃いインク枠と暗灰領域
  fillRgbaRect(raw, width, height, 60, 400, 540, 412, [34, 34, 34, 255]);
  fillRgbaRect(raw, width, height, 60, 440, 540, 620, [42, 42, 42, 255]);
  fillRgbaRect(raw, width, height, 100, 480, 500, 580, [235, 228, 212, 255]);
  fillRgbaRect(raw, width, height, 140, 520, 460, 540, [34, 34, 34, 255]);
  // 下部の薄い黄ばみ斑
  fillRgbaRect(raw, width, height, 70, 680, 530, 810, [218, 210, 192, 255]);
  return encodeRgbaRawToPng(width, height, raw);
}

function createThinInkPng(width = 600, height = 900) {
  const raw = createBlankRgbaRaw(width, height);
  fillRgbaRect(raw, width, height, 0, 0, width, height, [244, 244, 244, 255]);
  // 薄墨グレー太帯・濃淡比較
  fillRgbaRect(raw, width, height, 60, 80, 540, 180, [160, 160, 160, 255]);
  fillRgbaRect(raw, width, height, 60, 210, 540, 340, [128, 128, 128, 255]);
  fillRgbaRect(raw, width, height, 60, 370, 540, 460, [92, 92, 92, 255]);
  // 階段エッジ＆細線テスト領域 (80 / 180)
  fillRgbaRect(raw, width, height, 60, 510, 300, 670, [80, 80, 80, 255]);
  fillRgbaRect(raw, width, height, 300, 510, 540, 670, [180, 180, 180, 255]);
  fillRgbaRect(raw, width, height, 60, 700, 540, 840, [80, 80, 80, 255]);
  for (let x = 72; x < 528; x += 10) {
    fillRgbaRect(raw, width, height, x, 710, x + 4, 830, [180, 180, 180, 255]);
  }
  return encodeRgbaRawToPng(width, height, raw);
}

function createSeekColoredPagePng(
  pageNumber,
  totalPages,
  leftRgba,
  rightRgba,
  width = 600,
  height = 900,
) {
  const raw = createBlankRgbaRaw(width, height);
  const midX = Math.floor(width / 2);
  fillRgbaRect(raw, width, height, 0, 0, midX, height, leftRgba);
  fillRgbaRect(raw, width, height, midX, 0, width, height, rightRgba);

  const isTwoTone =
    leftRgba[0] !== rightRgba[0] ||
    leftRgba[1] !== rightRgba[1] ||
    leftRgba[2] !== rightRgba[2] ||
    leftRgba[3] !== rightRgba[3];
  if (isTwoTone) {
    const seamHalf = Math.min(8, Math.floor(width / 20));
    fillRgbaRect(
      raw,
      width,
      height,
      midX - seamHalf,
      0,
      midX + seamHalf,
      height,
      [255, 255, 255, 255],
    );
  }

  // 上部シーク進捗ヘッダー (ページ位置バー + ドット数)
  fillRgbaRect(raw, width, height, 0, 0, width, 64, [248, 250, 252, 255]);
  const fillWidth = Math.round((width * pageNumber) / totalPages);
  fillRgbaRect(raw, width, height, 0, 0, fillWidth, 14, [79, 70, 229, 255]);
  fillRgbaRect(
    raw,
    width,
    height,
    fillWidth,
    0,
    width,
    14,
    [203, 213, 225, 255],
  );
  for (let i = 0; i < pageNumber; i += 1) {
    const row = Math.floor(i / 10);
    const col = i % 10;
    const dx = 24 + col * 24;
    const dy = 22 + row * 18;
    fillRgbaRect(
      raw,
      width,
      height,
      dx,
      dy,
      dx + 14,
      dy + 12,
      [15, 23, 42, 255],
    );
  }
  fillRgbaRect(raw, width, height, 0, 62, width, 64, [15, 23, 42, 255]);

  return encodeRgbaRawToPng(width, height, raw);
}

/**
 * HO-08 実機検証用: 画質補正ラボ・20ページシーク・p.10横長単独を含む 20 ページ CBZ を生成する
 * @returns {Buffer}
 */
export function buildHo08ShaderSeekTestArchive() {
  const totalPages = 20;
  /** @type {readonly [number, number, number, number][]} */
  const palette = [
    [37, 99, 235, 255], // p.4 青
    [16, 185, 129, 255], // p.5 エメラルド
    [168, 85, 247, 255], // p.6 パープル
    [239, 68, 68, 255], // p.7 レッド
    [245, 158, 11, 255], // p.8 アンバー
    [6, 182, 212, 255], // p.9 シアン
    [236, 72, 153, 255], // p.11 ピンク
    [132, 204, 22, 255], // p.12 ライム
    [99, 102, 241, 255], // p.13 インディゴ
    [20, 184, 166, 255], // p.14 ティール
    [249, 115, 22, 255], // p.15 オレンジ
    [139, 92, 246, 255], // p.16 バイオレット
    [14, 165, 233, 255], // p.17 スカイ
    [234, 179, 8, 255], // p.18 イエロー
    [244, 63, 94, 255], // p.19 ローズ
  ];

  const entries = [
    { name: "001_cover_shader_lab.png", data: createShaderLabPng(600, 900) },
    { name: "002_yellow_paper.png", data: createYellowPaperPng(600, 900) },
    { name: "003_thin_ink.png", data: createThinInkPng(600, 900) },
  ];

  for (let page = 4; page <= 9; page += 1) {
    const color = palette[page - 4];
    entries.push({
      name: `${String(page).padStart(3, "0")}.png`,
      data: createSeekColoredPagePng(page, totalPages, color, color, 600, 900),
    });
  }

  entries.push({
    name: "010_landscape_spread.png",
    data: createSeekColoredPagePng(
      10,
      totalPages,
      [245, 130, 30, 255],
      [30, 195, 225, 255],
      1200,
      800,
    ),
  });

  for (let page = 11; page <= 19; page += 1) {
    const color = palette[page - 5];
    entries.push({
      name: `${String(page).padStart(3, "0")}.png`,
      data: createSeekColoredPagePng(page, totalPages, color, color, 600, 900),
    });
  }

  entries.push({
    name: "020_end.png",
    data: createSeekColoredPagePng(
      20,
      totalPages,
      [16, 185, 129, 255],
      [245, 158, 11, 255],
      600,
      900,
    ),
  });

  return buildDeterministicStoreZip(entries);
}

/**
 * @param {Uint8Array} raw
 * @param {number} width
 * @param {number} height
 * @param {number} x0
 * @param {number} y0
 * @param {number} x1
 * @param {number} y1
 * @param {number} frameWidth
 * @param {readonly [number, number, number, number]} frameRgba
 * @param {readonly [number, number, number, number]} interiorRgba
 * @param {number} dotCount
 */
function drawContentPanelWithDots(
  raw,
  width,
  height,
  x0,
  y0,
  x1,
  y1,
  frameWidth,
  frameRgba,
  interiorRgba,
  dotCount,
) {
  fillRgbaRect(raw, width, height, x0, y0, x1, y1, frameRgba);
  const ix0 = x0 + frameWidth;
  const iy0 = y0 + frameWidth;
  const ix1 = x1 - frameWidth;
  const iy1 = y1 - frameWidth;
  fillRgbaRect(raw, width, height, ix0, iy0, ix1, iy1, interiorRgba);

  const innerW = ix1 - ix0;
  const innerH = iy1 - iy0;
  const panelMargin = Math.max(16, Math.round(innerW * 0.08));
  const topBoxH = Math.round(innerH * 0.36);
  const botBoxY = iy0 + panelMargin + topBoxH + panelMargin;
  const botBoxH = Math.max(40, iy1 - panelMargin - botBoxY);

  // 上段コマ枠
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    iy0 + panelMargin,
    ix1 - panelMargin,
    iy0 + panelMargin + topBoxH,
    [255, 255, 255, 255],
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    iy0 + panelMargin,
    ix1 - panelMargin,
    iy0 + panelMargin + 6,
    frameRgba,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    iy0 + panelMargin + topBoxH - 6,
    ix1 - panelMargin,
    iy0 + panelMargin + topBoxH,
    frameRgba,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    iy0 + panelMargin,
    ix0 + panelMargin + 6,
    iy0 + panelMargin + topBoxH,
    frameRgba,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix1 - panelMargin - 6,
    iy0 + panelMargin,
    ix1 - panelMargin,
    iy0 + panelMargin + topBoxH,
    frameRgba,
  );

  // 下段コマ枠
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    botBoxY,
    ix1 - panelMargin,
    botBoxY + botBoxH,
    [255, 255, 255, 255],
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    botBoxY,
    ix1 - panelMargin,
    botBoxY + 6,
    frameRgba,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    botBoxY + botBoxH - 6,
    ix1 - panelMargin,
    botBoxY + botBoxH,
    frameRgba,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix0 + panelMargin,
    botBoxY,
    ix0 + panelMargin + 6,
    botBoxY + botBoxH,
    frameRgba,
  );
  fillRgbaRect(
    raw,
    width,
    height,
    ix1 - panelMargin - 6,
    botBoxY,
    ix1 - panelMargin,
    botBoxY + botBoxH,
    frameRgba,
  );

  // 識別用ページ番号ドット（上段コマ中央）
  const dotSize = Math.min(28, Math.max(16, Math.round(innerW * 0.055)));
  const dotGap = Math.max(10, Math.round(dotSize * 0.5));
  const totalDotsW = dotCount * dotSize + (dotCount - 1) * dotGap;
  const startDotX = Math.round((ix0 + ix1 - totalDotsW) / 2);
  const dotY = Math.round(iy0 + panelMargin + (topBoxH - dotSize) / 2);
  for (let i = 0; i < dotCount; i += 1) {
    const dx = startDotX + i * (dotSize + dotGap);
    fillRgbaRect(
      raw,
      width,
      height,
      dx,
      dotY,
      dx + dotSize,
      dotY + dotSize,
      frameRgba,
    );
  }
}

/**
 * 単ページ（複数マージン構成対応）PNG を決定論的に生成する
 * @param {{
 *   width: number;
 *   height: number;
 *   darkLeft: number;
 *   darkRight: number;
 *   darkTop: number;
 *   darkBottom: number;
 *   whiteLeft: number;
 *   whiteRight: number;
 *   whiteTop: number;
 *   whiteBottom: number;
 *   frameRgba: readonly [number, number, number, number];
 *   interiorRgba: readonly [number, number, number, number];
 *   dotCount: number;
 *   onPaintExtras?: (raw: Uint8Array, width: number, height: number, content: { x0: number; y0: number; x1: number; y1: number }) => void;
 * }} opts
 */
function createHo28SinglePagePng(opts) {
  const { width, height } = opts;
  const darkRgba = /** @type {const} */ ([12, 12, 14, 255]);
  const whiteRgba = /** @type {const} */ ([252, 252, 252, 255]);
  const raw = createBlankRgbaRaw(width, height);
  fillRgbaRect(raw, width, height, 0, 0, width, height, whiteRgba);

  if (opts.darkLeft > 0) {
    fillRgbaRect(raw, width, height, 0, 0, opts.darkLeft, height, darkRgba);
  }
  if (opts.darkRight > 0) {
    fillRgbaRect(
      raw,
      width,
      height,
      width - opts.darkRight,
      0,
      width,
      height,
      darkRgba,
    );
  }
  if (opts.darkTop > 0) {
    fillRgbaRect(raw, width, height, 0, 0, width, opts.darkTop, darkRgba);
  }
  if (opts.darkBottom > 0) {
    fillRgbaRect(
      raw,
      width,
      height,
      0,
      height - opts.darkBottom,
      width,
      height,
      darkRgba,
    );
  }

  const content = {
    x0: opts.darkLeft + opts.whiteLeft,
    y0: opts.darkTop + opts.whiteTop,
    x1: width - opts.darkRight - opts.whiteRight,
    y1: height - opts.darkBottom - opts.whiteBottom,
  };
  drawContentPanelWithDots(
    raw,
    width,
    height,
    content.x0,
    content.y0,
    content.x1,
    content.y1,
    16,
    opts.frameRgba,
    opts.interiorRgba,
    opts.dotCount,
  );
  if (opts.onPaintExtras !== undefined) {
    opts.onPaintExtras(raw, width, height, content);
  }
  return encodeRgbaRawToPng(width, height, raw);
}

/**
 * 横長見開き半裁用 PNG（1024x768 等、左右各半面に独立余白）を決定論的に生成する
 * @param {{
 *   width: number;
 *   height: number;
 *   left: {
 *     darkX: number;
 *     whiteX: number;
 *     darkY: number;
 *     whiteY: number;
 *     frameRgba: readonly [number, number, number, number];
 *     interiorRgba: readonly [number, number, number, number];
 *     dotCount: number;
 *   };
 *   right: {
 *     darkX: number;
 *     whiteX: number;
 *     darkY: number;
 *     whiteY: number;
 *     frameRgba: readonly [number, number, number, number];
 *     interiorRgba: readonly [number, number, number, number];
 *     dotCount: number;
 *   };
 * }} opts
 */
function createHo28SplitSpreadPng(opts) {
  const { width, height, left, right } = opts;
  const midX = Math.floor(width / 2);
  const darkRgba = /** @type {const} */ ([12, 12, 14, 255]);
  const whiteRgba = /** @type {const} */ ([252, 252, 252, 255]);
  const raw = createBlankRgbaRaw(width, height);
  fillRgbaRect(raw, width, height, 0, 0, width, height, whiteRgba);

  const paintHalf = (halfX0, halfX1, spec) => {
    if (spec.darkX > 0) {
      fillRgbaRect(
        raw,
        width,
        height,
        halfX0,
        0,
        halfX0 + spec.darkX,
        height,
        darkRgba,
      );
      fillRgbaRect(
        raw,
        width,
        height,
        halfX1 - spec.darkX,
        0,
        halfX1,
        height,
        darkRgba,
      );
    }
    if (spec.darkY > 0) {
      fillRgbaRect(raw, width, height, halfX0, 0, halfX1, spec.darkY, darkRgba);
      fillRgbaRect(
        raw,
        width,
        height,
        halfX0,
        height - spec.darkY,
        halfX1,
        height,
        darkRgba,
      );
    }
    drawContentPanelWithDots(
      raw,
      width,
      height,
      halfX0 + spec.darkX + spec.whiteX,
      spec.darkY + spec.whiteY,
      halfX1 - spec.darkX - spec.whiteX,
      height - spec.darkY - spec.whiteY,
      16,
      spec.frameRgba,
      spec.interiorRgba,
      spec.dotCount,
    );
  };

  paintHalf(0, midX, left);
  paintHalf(midX, width, right);
  return encodeRgbaRawToPng(width, height, raw);
}

/**
 * HO-28 実機検証用: オートクロップ（外周/15%上限/見開きノド保護/非対称保護/半裁各半面）＆半裁確認用 7 ページ CBZ を生成する
 * @returns {Buffer}
 */
export function buildHo28LayoutAutocropTestArchive() {
  const redMarker = /** @type {const} */ ([220, 38, 38, 255]);
  const blueMarker = /** @type {const} */ ([37, 99, 235, 255]);
  const coralBar = /** @type {const} */ ([249, 115, 22, 255]);
  const yellowBar = /** @type {const} */ ([234, 179, 8, 255]);

  return buildDeterministicStoreZip([
    {
      // p.1: 4辺均等 断裁黒影(4.6875%) + 白余白(7.8125%) = 12.5% → outer=0.12 (15%未満全辺カット)
      name: "001_cover_outer_crop.png",
      data: createHo28SinglePagePng({
        width: 768,
        height: 1024,
        darkLeft: 36,
        darkRight: 36,
        darkTop: 48,
        darkBottom: 48,
        whiteLeft: 60,
        whiteRight: 60,
        whiteTop: 80,
        whiteBottom: 80,
        frameRgba: [37, 99, 235, 255],
        interiorRgba: [219, 234, 254, 255],
        dotCount: 1,
      }),
    },
    {
      // p.2: rtl 見開き右頁（左辺ノド側に広い白72px + 黒影36px → 見開き時ノドはdarkOnly.left=0.046875のみカット）
      name: "002_spread_right_gutter.png",
      data: createHo28SinglePagePng({
        width: 768,
        height: 1024,
        darkLeft: 36,
        darkRight: 36,
        darkTop: 48,
        darkBottom: 48,
        whiteLeft: 72,
        whiteRight: 60,
        whiteTop: 80,
        whiteBottom: 80,
        frameRgba: [16, 185, 129, 255],
        interiorRgba: [209, 250, 229, 255],
        dotCount: 2,
        onPaintExtras: (raw, width, height, content) => {
          // ノド側（左端）赤帯 & 外周側（右端）青帯 + 位置合わせコーラル帯
          fillRgbaRect(
            raw,
            width,
            height,
            content.x0,
            content.y0,
            content.x0 + 16,
            content.y1,
            redMarker,
          );
          fillRgbaRect(
            raw,
            width,
            height,
            content.x1 - 16,
            content.y0,
            content.x1,
            content.y1,
            blueMarker,
          );
          for (const barY of [260, 480, 700]) {
            fillRgbaRect(
              raw,
              width,
              height,
              content.x0,
              barY,
              content.x0 + 76,
              barY + 60,
              coralBar,
            );
          }
        },
      }),
    },
    {
      // p.3: rtl 見開き左頁（右辺ノド側に広い白72px + 黒影36px → 見開き時ノドはdarkOnly.right=0.046875のみカット）
      name: "003_spread_left_gutter.png",
      data: createHo28SinglePagePng({
        width: 768,
        height: 1024,
        darkLeft: 36,
        darkRight: 36,
        darkTop: 48,
        darkBottom: 48,
        whiteLeft: 60,
        whiteRight: 72,
        whiteTop: 80,
        whiteBottom: 80,
        frameRgba: [245, 158, 11, 255],
        interiorRgba: [254, 243, 199, 255],
        dotCount: 3,
        onPaintExtras: (raw, width, height, content) => {
          // 外周側（左端）青帯 & ノド側（右端）赤帯 + 位置合わせコーラル帯
          fillRgbaRect(
            raw,
            width,
            height,
            content.x0,
            content.y0,
            content.x0 + 16,
            content.y1,
            blueMarker,
          );
          fillRgbaRect(
            raw,
            width,
            height,
            content.x1 - 16,
            content.y0,
            content.x1,
            content.y1,
            redMarker,
          );
          for (const barY of [260, 480, 700]) {
            fillRgbaRect(
              raw,
              width,
              height,
              content.x1 - 76,
              barY,
              content.x1,
              barY + 60,
              coralBar,
            );
          }
        },
      }),
    },
    {
      // p.4: 白大余白扉絵（全辺28.125%白余白 → 各辺最大15%上限クランプで中央紫カードが過拡大されないこと）
      name: "004_clamp15_title_page.png",
      data: createHo28SinglePagePng({
        width: 768,
        height: 1024,
        darkLeft: 0,
        darkRight: 0,
        darkTop: 0,
        darkBottom: 0,
        whiteLeft: 216,
        whiteRight: 216,
        whiteTop: 288,
        whiteBottom: 288,
        frameRgba: [147, 51, 234, 255],
        interiorRgba: [243, 232, 255, 255],
        dotCount: 4,
        onPaintExtras: (raw, width, height, content) => {
          fillRgbaRect(
            raw,
            width,
            height,
            content.x0 + 36,
            Math.round((content.y0 + content.y1) / 2) - 24,
            content.x1 - 36,
            Math.round((content.y0 + content.y1) / 2) + 24,
            yellowBar,
          );
        },
      }),
    },
    {
      // p.5: 非対称4辺（上=9.375%通常 / 左=12.5%通常 / 下=28.125%上限15%クランプ / 右=0%余白なし保護）
      name: "005_asymmetric_edges.png",
      data: createHo28SinglePagePng({
        width: 768,
        height: 1024,
        darkLeft: 36,
        darkRight: 0,
        darkTop: 32,
        darkBottom: 0,
        whiteLeft: 60,
        whiteRight: 0,
        whiteTop: 64,
        whiteBottom: 288,
        frameRgba: [236, 72, 153, 255],
        interiorRgba: [252, 231, 243, 255],
        dotCount: 5,
        onPaintExtras: (raw, width, height, content) => {
          // 右端 x=752..768 に黄色バーを接辺配置し、右辺 0% 保護で欠けないことを視覚確認
          fillRgbaRect(
            raw,
            width,
            height,
            content.x1 - 16,
            content.y0,
            content.x1,
            content.y1,
            yellowBar,
          );
        },
      }),
    },
    {
      // p.6: 横長見開き半裁対象（1024x768, 1.333 >= 1.2）左右で異なる余白幅 → 各半面外周を独立トリミング
      name: "006_half_split_spread.png",
      data: createHo28SplitSpreadPng({
        width: 1024,
        height: 768,
        left: {
          darkX: 24,
          whiteX: 48,
          darkY: 24,
          whiteY: 84,
          frameRgba: [244, 63, 94, 255],
          interiorRgba: [255, 228, 230, 255],
          dotCount: 2,
        },
        right: {
          darkX: 16,
          whiteX: 40,
          darkY: 24,
          whiteY: 60,
          frameRgba: [6, 182, 212, 255],
          interiorRgba: [207, 250, 254, 255],
          dotCount: 1,
        },
      }),
    },
    {
      // p.7: 最終頁横長見開き半裁対象（1024x768）左半面=全辺0.12、右半面=左右0.104375 & 上下25%→15%上限クランプ
      name: "007_half_split_clamp_end.png",
      data: createHo28SplitSpreadPng({
        width: 1024,
        height: 768,
        left: {
          darkX: 24,
          whiteX: 40,
          darkY: 36,
          whiteY: 60,
          frameRgba: [20, 184, 166, 255],
          interiorRgba: [204, 251, 241, 255],
          dotCount: 2,
        },
        right: {
          darkX: 24,
          whiteX: 32,
          darkY: 0,
          whiteY: 192,
          frameRgba: [99, 102, 241, 255],
          interiorRgba: [224, 231, 255, 255],
          dotCount: 1,
        },
      }),
    },
  ]);
}

export const MANUAL_TEST_ARCHIVES = [
  {
    filename: "ho05-cp932-zip64-test.cbz",
    build: buildHo05Cp932Zip64TestArchive,
  },
  {
    filename: "ho07-max-texture-test.cbz",
    build: buildHo07MaxTextureTestArchive,
  },
  {
    filename: "ho08-shader-seek-test.cbz",
    build: buildHo08ShaderSeekTestArchive,
  },
  {
    filename: "ho28-layout-autocrop-test.cbz",
    build: buildHo28LayoutAutocropTestArchive,
  },
];

/**
 * 手動検証用テストアーカイブ一式を指定ディレクトリへ書き出す
 * @param {string} [outputDir]
 * @returns {string[]}
 */
export function writeManualTestArchives(
  outputDir = path.resolve(process.cwd(), "test/fixtures/manual"),
) {
  fs.mkdirSync(outputDir, { recursive: true });
  const writtenPaths = [];
  for (const spec of MANUAL_TEST_ARCHIVES) {
    const targetPath = path.join(outputDir, spec.filename);
    fs.writeFileSync(targetPath, spec.build());
    writtenPaths.push(targetPath);
  }
  return writtenPaths;
}

const isCliEntry =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  const paths = writeManualTestArchives();
  for (const filePath of paths) {
    const stat = fs.statSync(filePath);
    console.log(
      `Generated ${path.relative(process.cwd(), filePath)} (${stat.size} bytes)`,
    );
  }
}
