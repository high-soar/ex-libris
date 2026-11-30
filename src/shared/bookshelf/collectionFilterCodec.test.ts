import { describe, expect, it } from "vitest";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  type BookshelfFilterCriteria,
} from "./bookshelfSearchEngine";
import {
  COLLECTION_NAME_MAX_LENGTH,
  SMART_FILTER_SCHEMA_VERSION,
  normalizeCollectionNameKey,
  parseSmartFilterJson,
  serializeSmartFilterJson,
  validateCollectionName,
} from "./collectionFilterCodec";

describe("collectionFilterCodec", () => {
  it("normalizeCollectionNameKeyがNFKC・前後トリム・連続空白圧縮・小文字化を行うこと (AC-BS-18)", () => {
    expect(normalizeCollectionNameKey("  ＳＦ　　傑作選  ")).toBe("sf 傑作選");
    expect(normalizeCollectionNameKey("My\t\nFavorite   Shelf")).toBe(
      "my favorite shelf",
    );
    expect(normalizeCollectionNameKey("   ")).toBe("");
  });

  it("validateCollectionNameが前後トリム・1〜40文字上限・アクティブ棚間の正規化同名重複を検証すること (AC-BS-18)", () => {
    // 正常（前後空白トリム）
    expect(
      validateCollectionName("  お気に入り  ", ["積読リスト", "SF 傑作選"]),
    ).toEqual({
      ok: true,
      normalizedName: "お気に入り",
      nameKey: "お気に入り",
    });

    // ちょうど40文字は許可
    const exact40 = "あ".repeat(COLLECTION_NAME_MAX_LENGTH);
    expect(validateCollectionName(exact40, [])).toEqual({
      ok: true,
      normalizedName: exact40,
      nameKey: exact40,
    });

    // 空文字・空白のみはエラー
    expect(validateCollectionName("   ", [])).toEqual({
      ok: false,
      error: "コレクション名を入力してください。",
    });

    // 41文字以上はエラー
    const over40 = "あ".repeat(COLLECTION_NAME_MAX_LENGTH + 1);
    expect(validateCollectionName(over40, [])).toEqual({
      ok: false,
      error: "コレクション名は40文字以内で入力してください。",
    });

    // NFKC・大文字小文字・連続空白を吸収した重複判定
    expect(validateCollectionName("ｓｆ　傑作選", ["SF   傑作選"])).toEqual({
      ok: false,
      error: "同じ名前のコレクションが既に存在します。",
    });

    // リネーム時は excludeCurrentName と正規化一致する自身の名称を許容し、他の既存名称は拒否
    expect(
      validateCollectionName("sf 傑作選", ["SF 傑作選", "積読"], "SF 傑作選"),
    ).toEqual({
      ok: true,
      normalizedName: "sf 傑作選",
      nameKey: "sf 傑作選",
    });
    expect(
      validateCollectionName("積読", ["SF 傑作選", "積読"], "SF 傑作選"),
    ).toEqual({
      ok: false,
      error: "同じ名前のコレクションが既に存在します。",
    });
  });

  it("serializeSmartFilterJsonが有効条件をv1スキーマで正規化シリアライズし、空条件時は例外を送出すること (AC-BS-19)", () => {
    expect(() =>
      serializeSmartFilterJson(EMPTY_BOOKSHELF_FILTER_CRITERIA),
    ).toThrow(
      "スマートコレクションの保存には1つ以上の絞り込み条件が必要です。",
    );

    expect(() =>
      serializeSmartFilterJson({
        query: "   ",
        rootFolderId: "   ",
        readStatus: "all",
        tags: ["", "  "],
      }),
    ).toThrow(
      "スマートコレクションの保存には1つ以上の絞り込み条件が必要です。",
    );

    const criteria: BookshelfFilterCriteria = {
      query: "  フリーレン  ",
      rootFolderId: " root-1 ",
      readStatus: "reading",
      tags: [" ファンタジー ", "冒険", "ファンタジー", "  "],
    };
    const serialized = serializeSmartFilterJson(criteria);
    expect(JSON.parse(serialized)).toEqual({
      version: SMART_FILTER_SCHEMA_VERSION,
      criteria: {
        query: "フリーレン",
        rootFolderId: "root-1",
        readStatus: "reading",
        tags: ["ファンタジー", "冒険"],
      },
    });
  });

  it("parseSmartFilterJsonが有効なv1スマートフィルタをホワイトリスト抽出して復元すること (AC-BS-19, AC-BS-21)", () => {
    const raw = JSON.stringify({
      version: 1,
      extraTopLevel: "ignored",
      criteria: {
        query: "  ダンジョン ",
        rootFolderId: " root-2 ",
        readStatus: "unread",
        tags: ["グルメ", " ファンタジー ", "グルメ", "   "],
        unknownField: "ignored",
      },
    });

    const result = parseSmartFilterJson(raw);
    expect(result).toEqual({
      status: "valid",
      criteria: {
        query: "ダンジョン",
        rootFolderId: "root-2",
        readStatus: "unread",
        tags: ["グルメ", "ファンタジー"],
      },
    });

    // rootFolderId が null・readStatus が completed のケース
    const nullRootResult = parseSmartFilterJson(
      JSON.stringify({
        version: 1,
        criteria: {
          query: "",
          rootFolderId: null,
          readStatus: "completed",
          tags: [],
        },
      }),
    );
    expect(nullRootResult).toEqual({
      status: "valid",
      criteria: {
        query: "",
        rootFolderId: null,
        readStatus: "completed",
        tags: [],
      },
    });
  });

  it("parseSmartFilterJsonが__proto__/constructor/prototypeの禁止キーを再帰検出しプロトタイプ汚染を遮断すること (AC-BS-21)", () => {
    const protoPayload =
      '{"version":1,"criteria":{"query":"test","rootFolderId":null,"readStatus":"all","tags":[],"__proto__":{"polluted":true}}}';
    const topProtoPayload =
      '{"__proto__":{"polluted":true},"version":1,"criteria":{"query":"test","rootFolderId":null,"readStatus":"all","tags":[]}}';
    const constructorPayload =
      '{"version":1,"criteria":{"query":"test","rootFolderId":null,"readStatus":"all","tags":[],"nested":{"constructor":{"prototype":{"polluted":true}}}}}';
    const prototypePayload =
      '{"version":1,"prototype":{},"criteria":{"query":"test","rootFolderId":null,"readStatus":"all","tags":[]}}';

    expect(parseSmartFilterJson(protoPayload)).toEqual({
      status: "invalid",
      reason: "forbidden-key",
    });
    expect(parseSmartFilterJson(topProtoPayload)).toEqual({
      status: "invalid",
      reason: "forbidden-key",
    });
    expect(parseSmartFilterJson(constructorPayload)).toEqual({
      status: "invalid",
      reason: "forbidden-key",
    });
    expect(parseSmartFilterJson(prototypePayload)).toEqual({
      status: "invalid",
      reason: "forbidden-key",
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("parseSmartFilterJsonがnull・構文不正・スキーマ不正・バージョン不一致・型不正・空条件を安全にinvalidへフォールバックすること (AC-BS-21)", () => {
    expect(parseSmartFilterJson(null)).toEqual({
      status: "invalid",
      reason: "null-input",
    });
    expect(parseSmartFilterJson("{broken-json")).toEqual({
      status: "invalid",
      reason: "invalid-json",
    });
    expect(parseSmartFilterJson("null")).toEqual({
      status: "invalid",
      reason: "invalid-structure",
    });
    expect(parseSmartFilterJson("[]")).toEqual({
      status: "invalid",
      reason: "invalid-structure",
    });
    expect(parseSmartFilterJson("{}")).toEqual({
      status: "invalid",
      reason: "invalid-structure",
    });
    expect(
      parseSmartFilterJson(JSON.stringify({ version: 2, criteria: {} })),
    ).toEqual({
      status: "invalid",
      reason: "unsupported-version",
    });
    expect(parseSmartFilterJson(JSON.stringify({ version: 1 }))).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    expect(
      parseSmartFilterJson(JSON.stringify({ version: 1, criteria: null })),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    // query 型不正
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: 123,
            rootFolderId: null,
            readStatus: "all",
            tags: [],
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    // rootFolderId が空文字または非文字列
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: "a",
            rootFolderId: "  ",
            readStatus: "all",
            tags: [],
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: "a",
            rootFolderId: 42,
            readStatus: "all",
            tags: [],
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    // readStatus 不正
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: "a",
            rootFolderId: null,
            readStatus: "invalid-status",
            tags: [],
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    // tags 非配列または非文字列要素
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: "a",
            rootFolderId: null,
            readStatus: "all",
            tags: "not-array",
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: "a",
            rootFolderId: null,
            readStatus: "all",
            tags: [123],
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "invalid-criteria",
    });
    // 抽出結果が空条件
    expect(
      parseSmartFilterJson(
        JSON.stringify({
          version: 1,
          criteria: {
            query: "   ",
            rootFolderId: null,
            readStatus: "all",
            tags: ["  "],
          },
        }),
      ),
    ).toEqual({
      status: "invalid",
      reason: "empty-criteria",
    });
  });
});
