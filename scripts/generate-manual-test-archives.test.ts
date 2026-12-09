import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { analyzePageCropMetrics } from "../src/engine/crop/autoCropAnalyzer";
import type { CropEdgeInsets } from "../src/engine/types";
import { createMemoryReader } from "../src/engine/zip/__fixtures__/zipBuilder";
import {
  parseZipDirectory,
  readCompressedPageSlice,
} from "../src/engine/zip/zipParser";
import {
  buildDeterministicCp932Zip64,
  buildHo05Cp932Zip64TestArchive,
  buildHo07MaxTextureTestArchive,
  buildHo08ShaderSeekTestArchive,
  buildHo28LayoutAutocropTestArchive,
  computeCrc32,
  MANUAL_TEST_ARCHIVES,
  writeManualTestArchives,
} from "./generate-manual-test-archives.mjs";

const repoRoot = process.cwd();

interface ZipEntryMeta {
  name: string;
  data: Uint8Array;
}

function readStoreZipEntries(zipBytes: Uint8Array): ZipEntryMeta[] {
  const buf = Buffer.from(zipBytes);
  const entries: ZipEntryMeta[] = [];
  let offset = 0;
  while (offset + 4 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const crc = buf.readUInt32LE(offset + 14);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const data = buf.subarray(dataStart, dataEnd);
    expect(computeCrc32(data)).toBe(crc);
    entries.push({ name, data });
    offset = dataEnd;
  }
  return entries;
}

function readPngDimensions(pngBytes: Uint8Array): {
  width: number;
  height: number;
} {
  const buf = Buffer.from(pngBytes);
  expect(buf.subarray(0, 8)).toEqual(
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function decodeNoFilterRgbaPng(pngBytes: Uint8Array): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const buf = Buffer.from(pngBytes);
  const { width, height } = readPngDimensions(buf);
  let cursor = 8;
  const idatParts: Buffer[] = [];
  while (cursor + 12 <= buf.length) {
    const len = buf.readUInt32BE(cursor);
    const type = buf.subarray(cursor + 4, cursor + 8).toString("ascii");
    const data = buf.subarray(cursor + 8, cursor + 8 + len);
    if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    cursor += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const rgba = new Uint8Array(width * height * 4);
  const stride = 1 + width * 4;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride + 1;
    rgba.set(raw.subarray(rowStart, rowStart + width * 4), y * width * 4);
  }
  return { width, height, rgba };
}

function downsample4x(
  rgba: Uint8Array,
  width: number,
  height: number,
): { sampleWidth: number; sampleHeight: number; sampleRgba: Uint8Array } {
  const sampleWidth = width / 4;
  const sampleHeight = height / 4;
  const sampleRgba = new Uint8Array(sampleWidth * sampleHeight * 4);
  for (let sy = 0; sy < sampleHeight; sy += 1) {
    for (let sx = 0; sx < sampleWidth; sx += 1) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (let dy = 0; dy < 4; dy += 1) {
        for (let dx = 0; dx < 4; dx += 1) {
          const idx = ((sy * 4 + dy) * width + (sx * 4 + dx)) * 4;
          rSum += rgba[idx];
          gSum += rgba[idx + 1];
          bSum += rgba[idx + 2];
          aSum += rgba[idx + 3];
        }
      }
      const outIdx = (sy * sampleWidth + sx) * 4;
      sampleRgba[outIdx] = Math.round(rSum / 16);
      sampleRgba[outIdx + 1] = Math.round(gSum / 16);
      sampleRgba[outIdx + 2] = Math.round(bSum / 16);
      sampleRgba[outIdx + 3] = Math.round(aSum / 16);
    }
  }
  return { sampleWidth, sampleHeight, sampleRgba };
}

function expectCropInsetsClose(
  actual: CropEdgeInsets | undefined,
  expected: CropEdgeInsets,
): void {
  expect(actual).toBeDefined();
  expect(actual!.left).toBeCloseTo(expected.left, 5);
  expect(actual!.right).toBeCloseTo(expected.right, 5);
  expect(actual!.top).toBeCloseTo(expected.top, 5);
  expect(actual!.bottom).toBeCloseTo(expected.bottom, 5);
}

function readNoFilterRgbaPngPixel(
  pngBytes: Uint8Array,
  x: number,
  y: number,
): [number, number, number, number] {
  const { width, rgba } = decodeNoFilterRgbaPng(pngBytes);
  const offset = (y * width + x) * 4;
  return [rgba[offset], rgba[offset + 1], rgba[offset + 2], rgba[offset + 3]];
}

describe("generate-manual-test-archives", () => {
  it("buildDeterministicCp932Zip64 と buildHo05Cp932Zip64TestArchive が CP932 復元・自然順・__MACOSX 除外・ZIP64 飽和構造を満たすこと", async () => {
    const samplePayload = new Uint8Array([1, 2, 3, 4]);
    const rawZip64 = buildDeterministicCp932Zip64([
      {
        name: new Uint8Array([0x82, 0xa0, 0x2e, 0x70, 0x6e, 0x67]), // "あ.png"
        data: samplePayload,
        flags: 0,
      },
    ]);
    expect(rawZip64.byteLength).toBeGreaterThan(22 + 20 + 56);

    const archive = buildHo05Cp932Zip64TestArchive();
    const buf = Buffer.from(archive);

    // 末尾構造: ZIP64 EOCD Record (56B) + ZIP64 EOCD Locator (20B) + 飽和 Standard EOCD (22B)
    const stdEocdOffset = buf.length - 22;
    const locatorOffset = stdEocdOffset - 20;
    const z64EocdOffset = locatorOffset - 56;

    expect(buf.readUInt32LE(stdEocdOffset)).toBe(0x06054b50);
    expect(buf.readUInt16LE(stdEocdOffset + 4)).toBe(0xffff);
    expect(buf.readUInt16LE(stdEocdOffset + 6)).toBe(0xffff);
    expect(buf.readUInt16LE(stdEocdOffset + 8)).toBe(0xffff);
    expect(buf.readUInt16LE(stdEocdOffset + 10)).toBe(0xffff);
    expect(buf.readUInt32LE(stdEocdOffset + 12)).toBe(0xffffffff);
    expect(buf.readUInt32LE(stdEocdOffset + 16)).toBe(0xffffffff);

    expect(buf.readUInt32LE(locatorOffset)).toBe(0x07064b50);
    expect(buf.readBigUInt64LE(locatorOffset + 8)).toBe(BigInt(z64EocdOffset));
    expect(buf.readUInt32LE(locatorOffset + 16)).toBe(1);

    expect(buf.readUInt32LE(z64EocdOffset)).toBe(0x06064b50);
    expect(buf.readBigUInt64LE(z64EocdOffset + 4)).toBe(44n);
    expect(buf.readBigUInt64LE(z64EocdOffset + 24)).toBe(5n);
    expect(buf.readBigUInt64LE(z64EocdOffset + 32)).toBe(5n);
    const cdSize = Number(buf.readBigUInt64LE(z64EocdOffset + 40));
    const cdOffset = Number(buf.readBigUInt64LE(z64EocdOffset + 48));
    expect(cdOffset + cdSize).toBe(z64EocdOffset);

    // 各 CDH が 0xFFFFFFFF 飽和 + 24B 0x0001 Extra Field を持ち、GPBF Bit 11 = 0 であること
    let cursor = cdOffset;
    let cdhCount = 0;
    while (cursor < z64EocdOffset) {
      expect(buf.readUInt32LE(cursor)).toBe(0x02014b50);
      expect(buf.readUInt16LE(cursor + 8) & 0x0800).toBe(0);
      expect(buf.readUInt32LE(cursor + 20)).toBe(0xffffffff);
      expect(buf.readUInt32LE(cursor + 24)).toBe(0xffffffff);
      expect(buf.readUInt32LE(cursor + 42)).toBe(0xffffffff);
      const nameLen = buf.readUInt16LE(cursor + 28);
      const extraLen = buf.readUInt16LE(cursor + 30);
      const commentLen = buf.readUInt16LE(cursor + 32);
      expect(extraLen).toBe(28);
      const extraStart = cursor + 46 + nameLen;
      expect(buf.readUInt16LE(extraStart)).toBe(0x0001);
      expect(buf.readUInt16LE(extraStart + 2)).toBe(24);
      cursor += 46 + nameLen + extraLen + commentLen;
      cdhCount += 1;
    }
    expect(cdhCount).toBe(5);

    // 実 parseZipDirectory + readCompressedPageSlice による CP932 復元・自然順・__MACOSX 除外・ZIP64 飽和解除検証
    const reader = createMemoryReader(
      archive,
      "manual:ho05-cp932-zip64-test.cbz",
    );
    const entries = await parseZipDirectory(reader);

    expect(entries.map((entry) => entry.entryName)).toEqual([
      "第1話/001.png",
      "第1話/①特典.png",
      "第2話/002.png",
      "第10話/010.png",
    ]);
    // 物理格納順は逆順（010 -> 002 -> ①特典 -> 001）であること
    expect(entries[3].localHeaderOffset).toBeLessThan(
      entries[2].localHeaderOffset,
    );
    expect(entries[2].localHeaderOffset).toBeLessThan(
      entries[1].localHeaderOffset,
    );
    expect(entries[1].localHeaderOffset).toBeLessThan(
      entries[0].localHeaderOffset,
    );

    const expectedBodyColors: readonly [number, number, number, number][] = [
      [239, 68, 68, 255], // p.1: 赤
      [234, 179, 8, 255], // p.2: 黄
      [16, 185, 129, 255], // p.3: 緑
      [37, 99, 235, 255], // p.4: 青
    ];

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const slice = await readCompressedPageSlice(reader, entry);
      const pngBytes =
        entry.compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
      expect(readPngDimensions(pngBytes)).toEqual({ width: 600, height: 900 });
      expect(readNoFilterRgbaPngPixel(pngBytes, 300, 450)).toEqual(
        expectedBodyColors[i],
      );
      // 上部ヘッダーの i+1 個目ドット (x = 24 + i * 24 + 4, y = 26) が濃色 [15,23,42,255] で、i+2 個目位置は背景色 [248,250,252,255]
      expect(readNoFilterRgbaPngPixel(pngBytes, 24 + i * 24 + 4, 26)).toEqual([
        15, 23, 42, 255,
      ]);
      expect(
        readNoFilterRgbaPngPixel(pngBytes, 24 + (i + 1) * 24 + 4, 26),
      ).toEqual([248, 250, 252, 255]);
    }
  });

  it("リポジトリ内の test/fixtures/manual/ho05-cp932-zip64-test.cbz が生成結果とバイナリ完全一致すること", () => {
    const fixturePath = path.resolve(
      repoRoot,
      "test/fixtures/manual/ho05-cp932-zip64-test.cbz",
    );
    expect(fs.existsSync(fixturePath)).toBe(true);
    const committed = fs.readFileSync(fixturePath);
    const generated = buildHo05Cp932Zip64TestArchive();
    expect(committed.equals(generated)).toBe(true);
  });

  it("ho07-max-texture-test.cbz が 6 ページ構成と 8448x256 / 16640x256 の有効 PNG を含むこと", () => {
    const archive = buildHo07MaxTextureTestArchive();
    const entries = readStoreZipEntries(archive);

    expect(entries.map((entry) => entry.name)).toEqual([
      "001.png",
      "002.png",
      "003.png",
      "004_over8192.png",
      "005_over16384.png",
      "006.png",
    ]);

    expect(readPngDimensions(entries[0].data)).toEqual({
      width: 600,
      height: 900,
    });
    expect(readPngDimensions(entries[3].data)).toEqual({
      width: 8448,
      height: 256,
    });
    expect(readPngDimensions(entries[4].data)).toEqual({
      width: 16640,
      height: 256,
    });
  });

  it("リポジトリ内の test/fixtures/manual/ho07-max-texture-test.cbz が生成結果とバイナリ完全一致すること", () => {
    const fixturePath = path.resolve(
      repoRoot,
      "test/fixtures/manual/ho07-max-texture-test.cbz",
    );
    expect(fs.existsSync(fixturePath)).toBe(true);
    const committed = fs.readFileSync(fixturePath);
    const generated = buildHo07MaxTextureTestArchive();
    expect(committed.equals(generated)).toBe(true);
  });

  it("ho08-shader-seek-test.cbz が 20 ページ構成・解像度・4象限シェーダーラボ画素値を含むこと", () => {
    const archive = buildHo08ShaderSeekTestArchive();
    const entries = readStoreZipEntries(archive);

    expect(entries).toHaveLength(20);
    expect(entries.map((entry) => entry.name)).toEqual([
      "001_cover_shader_lab.png",
      "002_yellow_paper.png",
      "003_thin_ink.png",
      "004.png",
      "005.png",
      "006.png",
      "007.png",
      "008.png",
      "009.png",
      "010_landscape_spread.png",
      "011.png",
      "012.png",
      "013.png",
      "014.png",
      "015.png",
      "016.png",
      "017.png",
      "018.png",
      "019.png",
      "020_end.png",
    ]);

    entries.forEach((entry, index) => {
      if (index === 9) {
        expect(readPngDimensions(entry.data)).toEqual({
          width: 1200,
          height: 800,
        });
      } else {
        expect(readPngDimensions(entry.data)).toEqual({
          width: 600,
          height: 900,
        });
      }
    });

    const labPng = entries[0].data;
    // 左上: 黄ばみ紙色
    expect(readNoFilterRgbaPngPixel(labPng, 60, 40)).toEqual([
      235, 228, 212, 255,
    ]);
    // 右上: 裏写り暗灰
    expect(readNoFilterRgbaPngPixel(labPng, 340, 40)).toEqual([
      42, 42, 42, 255,
    ]);
    // 左下: 薄墨グレー
    expect(readNoFilterRgbaPngPixel(labPng, 150, 675)).toEqual([
      128, 128, 128, 255,
    ]);
    // 右下: 鋭い階段エッジ (80 / 180)
    expect(readNoFilterRgbaPngPixel(labPng, 350, 520)).toEqual([
      80, 80, 80, 255,
    ]);
    expect(readNoFilterRgbaPngPixel(labPng, 520, 520)).toEqual([
      180, 180, 180, 255,
    ]);
  });

  it("リポジトリ内の test/fixtures/manual/ho08-shader-seek-test.cbz が生成結果とバイナリ完全一致すること", () => {
    const fixturePath = path.resolve(
      repoRoot,
      "test/fixtures/manual/ho08-shader-seek-test.cbz",
    );
    expect(fs.existsSync(fixturePath)).toBe(true);
    const committed = fs.readFileSync(fixturePath);
    const generated = buildHo08ShaderSeekTestArchive();
    expect(committed.equals(generated)).toBe(true);
  });

  it("ho28-layout-autocrop-test.cbz が 7 ページ構成・解像度・オートクロップ/ノド保護/15%クランプ/半裁解析結果を満たすこと", () => {
    const archive = buildHo28LayoutAutocropTestArchive();
    const entries = readStoreZipEntries(archive);

    expect(entries.map((entry) => entry.name)).toEqual([
      "001_cover_outer_crop.png",
      "002_spread_right_gutter.png",
      "003_spread_left_gutter.png",
      "004_clamp15_title_page.png",
      "005_asymmetric_edges.png",
      "006_half_split_spread.png",
      "007_half_split_clamp_end.png",
    ]);

    const analyzed = entries.map((entry) => {
      const { width, height, rgba } = decodeNoFilterRgbaPng(entry.data);
      const { sampleWidth, sampleHeight, sampleRgba } = downsample4x(
        rgba,
        width,
        height,
      );
      return {
        name: entry.name,
        width,
        height,
        metrics: analyzePageCropMetrics(
          sampleRgba,
          sampleWidth,
          sampleHeight,
          width,
          height,
        ),
      };
    });

    // p.1: 4辺均等 12.5% → outer=0.12, darkOnly=0.046875
    expect(analyzed[0].width).toBe(768);
    expect(analyzed[0].height).toBe(1024);
    expectCropInsetsClose(analyzed[0].metrics.darkOnly, {
      left: 0.046875,
      right: 0.046875,
      top: 0.046875,
      bottom: 0.046875,
    });
    expectCropInsetsClose(analyzed[0].metrics.outer, {
      left: 0.12,
      right: 0.12,
      top: 0.12,
      bottom: 0.12,
    });

    // p.2: rtl 右側頁（左辺ノド広白72px + 黒36px）
    expectCropInsetsClose(analyzed[1].metrics.darkOnly, {
      left: 0.046875,
      right: 0.046875,
      top: 0.046875,
      bottom: 0.046875,
    });
    expectCropInsetsClose(analyzed[1].metrics.outer, {
      left: 0.135625,
      right: 0.12,
      top: 0.12,
      bottom: 0.12,
    });

    // p.3: rtl 左側頁（右辺ノド広白72px + 黒36px）
    expectCropInsetsClose(analyzed[2].metrics.darkOnly, {
      left: 0.046875,
      right: 0.046875,
      top: 0.046875,
      bottom: 0.046875,
    });
    expectCropInsetsClose(analyzed[2].metrics.outer, {
      left: 0.12,
      right: 0.135625,
      top: 0.12,
      bottom: 0.12,
    });

    // p.4: 白大余白扉絵（全辺 28.125% → 15% 上限クランプ）
    expectCropInsetsClose(analyzed[3].metrics.darkOnly, {
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
    });
    expectCropInsetsClose(analyzed[3].metrics.outer, {
      left: 0.15,
      right: 0.15,
      top: 0.15,
      bottom: 0.15,
    });

    // p.5: 非対称4辺（左0.12 / 右0 / 上0.08875 / 下0.15クランプ）
    expectCropInsetsClose(analyzed[4].metrics.darkOnly, {
      left: 0.046875,
      right: 0,
      top: 0.03125,
      bottom: 0,
    });
    expectCropInsetsClose(analyzed[4].metrics.outer, {
      left: 0.12,
      right: 0,
      top: 0.08875,
      bottom: 0.15,
    });

    // p.6: 横長見開き半裁対象（1024x768, 各半面独立クロップ）
    expect(analyzed[5].width).toBe(1024);
    expect(analyzed[5].height).toBe(768);
    expectCropInsetsClose(analyzed[5].metrics.leftHalfOuter, {
      left: 0.135625,
      right: 0.135625,
      top: 0.135625,
      bottom: 0.135625,
    });
    expectCropInsetsClose(analyzed[5].metrics.rightHalfOuter, {
      left: 0.104375,
      right: 0.104375,
      top: 0.104375,
      bottom: 0.104375,
    });

    // p.7: 最終頁横長見開き半裁（左半面0.12 / 右半面左右0.104375・上下0.15クランプ）
    expect(analyzed[6].width).toBe(1024);
    expect(analyzed[6].height).toBe(768);
    expectCropInsetsClose(analyzed[6].metrics.leftHalfOuter, {
      left: 0.12,
      right: 0.12,
      top: 0.12,
      bottom: 0.12,
    });
    expectCropInsetsClose(analyzed[6].metrics.rightHalfOuter, {
      left: 0.104375,
      right: 0.104375,
      top: 0.15,
      bottom: 0.15,
    });
  });

  it("リポジトリ内の test/fixtures/manual/ho28-layout-autocrop-test.cbz が生成結果とバイナリ完全一致すること", () => {
    const fixturePath = path.resolve(
      repoRoot,
      "test/fixtures/manual/ho28-layout-autocrop-test.cbz",
    );
    expect(fs.existsSync(fixturePath)).toBe(true);
    const committed = fs.readFileSync(fixturePath);
    const generated = buildHo28LayoutAutocropTestArchive();
    expect(committed.equals(generated)).toBe(true);
  });

  it("writeManualTestArchives が一時ディレクトリへ定義済み 4 アーカイブを書き出せること", () => {
    const tmpDir = fs.mkdtempSync("/tmp/ex-libris-manual-fixtures-");
    try {
      const written = writeManualTestArchives(tmpDir);
      expect(written).toHaveLength(MANUAL_TEST_ARCHIVES.length);
      expect(MANUAL_TEST_ARCHIVES.map((spec) => spec.filename)).toEqual([
        "ho05-cp932-zip64-test.cbz",
        "ho07-max-texture-test.cbz",
        "ho08-shader-seek-test.cbz",
        "ho28-layout-autocrop-test.cbz",
      ]);
      for (const writtenPath of written) {
        expect(fs.existsSync(writtenPath)).toBe(true);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
