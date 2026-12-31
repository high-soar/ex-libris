import { describe, expect, it } from "vitest";
import {
  classifyHttpStatusError,
  DEFAULT_METADATA_HTTP_TIMEOUT_MS,
  MAX_RETRY_AFTER_MS,
  MetadataHttpError,
  parseRetryAfterMs,
  sanitizeMetadataDiagnosticText,
  sanitizeMetadataUrl,
} from "./metadataHttpErrors";

describe("metadataHttpErrors", () => {
  describe("sanitizeMetadataUrl / sanitizeMetadataDiagnosticText", () => {
    it("有効な http/https URL からクエリ・フラグメントを完全除去して origin + pathname のみ返す (AC-MD-06)", () => {
      expect(
        sanitizeMetadataUrl(
          "https://ndlsearch.ndl.go.jp/api/opensearch?title=%E7%A7%98%E5%AF%86%E4%BD%9C%E5%93%81&creator=%E8%91%97%E8%80%85A#top",
        ),
      ).toBe("https://ndlsearch.ndl.go.jp/api/opensearch");
      expect(
        sanitizeMetadataUrl(
          "  https://www.googleapis.com/books/v1/volumes?q=intitle:秘密作品&key=AIzaSecret123  ",
        ),
      ).toBe("https://www.googleapis.com/books/v1/volumes");
      expect(
        sanitizeMetadataUrl("http://example.com:8080/api/v1?q=secret#frag"),
      ).toBe("http://example.com:8080/api/v1");
    });

    it("非 URL 文字列および非 http スキームでは ? / # 以降を切り落として機密マスクを適用する (AC-MD-06)", () => {
      expect(
        sanitizeMetadataUrl(
          "/api/opensearch?title=秘密作品&key=AIzaSecret123#hash",
        ),
      ).toBe("/api/opensearch");
      expect(sanitizeMetadataUrl("relative/path#fragment")).toBe(
        "relative/path",
      );
      expect(
        sanitizeMetadataUrl("ftp://files.example.com/books?token=secret123"),
      ).toBe("ftp://files.example.com/books");
      expect(
        sanitizeMetadataUrl("raw-endpoint Bearer ya29.secret_token_abc"),
      ).toBe("raw-endpoint Bearer [REDACTED]");
    });

    it("テキスト内に埋め込まれた URL クエリ・フラグメントを除去した上で機密文字列をマスクする (AC-MD-06)", () => {
      const sanitized = sanitizeMetadataDiagnosticText(
        'Failed GET https://ndlsearch.ndl.go.jp/api/opensearch?title=シークレット作品&creator=秘密著者 and https://www.googleapis.com/books/v1/volumes?q=intitle:作品A&key=AIzaSecret#frag with Bearer ya29.abc123 {"api_key":"raw_secret"}',
      );
      expect(sanitized).toBe(
        'Failed GET https://ndlsearch.ndl.go.jp/api/opensearch and https://www.googleapis.com/books/v1/volumes with Bearer [REDACTED] {"api_key":"[REDACTED]"}',
      );
      expect(sanitized).not.toContain("シークレット作品");
      expect(sanitized).not.toContain("秘密著者");
      expect(sanitized).not.toContain("AIzaSecret");
      expect(sanitized).not.toContain("ya29.abc123");
      expect(sanitized).not.toContain("raw_secret");
    });

    it("クエリ内に括弧・カンマ・セミコロンを含む URL や外側括弧・文末句読点で囲まれた URL でもクエリを残さず外側文脈記号のみ復元する (AC-MD-06)", () => {
      expect(
        sanitizeMetadataDiagnosticText(
          "(https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密作品(完全版)&creator=秘密著者)",
        ),
      ).toBe("(https://ndlsearch.ndl.go.jp/api/opensearch)");

      expect(
        sanitizeMetadataDiagnosticText(
          "エラー詳細: https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密作品(完全版),特別編&creator=秘密著者;A",
        ),
      ).toBe("エラー詳細: https://ndlsearch.ndl.go.jp/api/opensearch");

      expect(
        sanitizeMetadataDiagnosticText(
          "失敗一覧: [https://www.googleapis.com/books/v1/volumes?q=intitle:秘密(1),2;3&key=AIzaSecret].",
        ),
      ).toBe("失敗一覧: [https://www.googleapis.com/books/v1/volumes].");

      expect(
        sanitizeMetadataDiagnosticText(
          "対象={https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密(A)}, 次=ok;",
        ),
      ).toBe("対象={https://ndlsearch.ndl.go.jp/api/opensearch}, 次=ok;");

      // 閉じ括弧がクエリ内括弧と対応している裸 URL では閉じ括弧を復元せず完全除去する
      expect(
        sanitizeMetadataDiagnosticText(
          "https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密作品(完全版)",
        ),
      ).toBe("https://ndlsearch.ndl.go.jp/api/opensearch");
    });

    it("classifyHttpStatusError は空白・括弧・カンマを含む未エンコード URL でも error.url と error.message のサニタイズ結果を完全一致させる (AC-MD-06)", () => {
      const rawUrl =
        "https://www.googleapis.com/books/v1/volumes?q=intitle:秘密作品 (完全版), inauthor:秘密著者&key=AIzaRawSecret";
      const err429 = classifyHttpStatusError(429, rawUrl, {});
      const err503 = classifyHttpStatusError(503, rawUrl, {});
      const err400 = classifyHttpStatusError(400, rawUrl, {});
      const err199 = classifyHttpStatusError(199, rawUrl, {});

      for (const err of [err429, err503, err400, err199]) {
        expect(err.url).toBe("https://www.googleapis.com/books/v1/volumes");
        expect(err.message).toContain(
          "https://www.googleapis.com/books/v1/volumes",
        );
        expect(err.message).not.toContain("秘密作品");
        expect(err.message).not.toContain("完全版");
        expect(err.message).not.toContain("秘密著者");
        expect(err.message).not.toContain("AIzaRawSecret");
      }
    });
  });

  describe("MetadataHttpError", () => {
    it("既定タイムアウトと Retry-After 上限（10分=600_000ms）の定数を提供する (AC-MD-01)", () => {
      expect(DEFAULT_METADATA_HTTP_TIMEOUT_MS).toBe(10_000);
      expect(MAX_RETRY_AFTER_MS).toBe(600_000);
    });

    it("message と url からクエリ・フラグメント（作品名・著者名・API キー含む）を完全除去し機密トークンを [REDACTED] にマスクする (AC-MD-06)", () => {
      const error = new MetadataHttpError(
        "RATE_LIMITED",
        "Request failed for https://www.googleapis.com/books/v1/volumes?q=intitle:秘密タイトル&key=AIzaSecretKey123#sec with Bearer ya29.secret_token",
        {
          httpStatus: 429,
          retryAfterMs: 5_000,
          url: "https://www.googleapis.com/books/v1/volumes?q=intitle:秘密タイトル&key=AIzaSecretKey123#sec",
        },
      );

      expect(error.name).toBe("MetadataHttpError");
      expect(error.code).toBe("RATE_LIMITED");
      expect(error.httpStatus).toBe(429);
      expect(error.retryAfterMs).toBe(5_000);
      expect(error.isRetryable).toBe(true);
      expect(error.url).toBe("https://www.googleapis.com/books/v1/volumes");
      expect(error.message).toBe(
        "Request failed for https://www.googleapis.com/books/v1/volumes with Bearer [REDACTED]",
      );
      expect(error.message).not.toContain("秘密タイトル");
      expect(error.message).not.toContain("AIzaSecretKey123");
      expect(error.message).not.toContain("ya29.secret_token");
      expect(error.message).not.toContain("?");
    });

    it("エラーコードに応じた既定の isRetryable と明示オーバーライド・cause を反映する (AC-MD-01)", () => {
      const cause = new Error("underlying failure");

      expect(new MetadataHttpError("TIMEOUT", "timeout").isRetryable).toBe(
        true,
      );
      expect(new MetadataHttpError("SERVER_ERROR", "server").isRetryable).toBe(
        true,
      );
      expect(
        new MetadataHttpError("NETWORK_ERROR", "network").isRetryable,
      ).toBe(true);
      expect(new MetadataHttpError("CLIENT_ERROR", "client").isRetryable).toBe(
        false,
      );
      expect(new MetadataHttpError("ABORTED", "aborted").isRetryable).toBe(
        false,
      );

      const overridden = new MetadataHttpError("RATE_LIMITED", "quota", {
        httpStatus: 429,
        isRetryable: false,
        cause,
      });
      expect(overridden.isRetryable).toBe(false);
      expect(overridden.cause).toBe(cause);
      expect(overridden.url).toBeUndefined();
    });
  });

  describe("parseRetryAfterMs", () => {
    it("ヘッダ未指定または Retry-After 不在・空文字時は undefined を返す (AC-MD-01)", () => {
      expect(parseRetryAfterMs(undefined)).toBeUndefined();
      expect(parseRetryAfterMs({})).toBeUndefined();
      expect(parseRetryAfterMs({ "Retry-After": "   " })).toBeUndefined();
    });

    it("大文字小文字を区別せず非負整数秒数をミリ秒へ変換し 0..600_000ms にクランプする (AC-MD-01)", () => {
      expect(parseRetryAfterMs({ "retry-after": "0" })).toBe(0);
      expect(parseRetryAfterMs({ "Retry-After": "5" })).toBe(5_000);
      expect(parseRetryAfterMs({ "Retry-After": "120" })).toBe(120_000);
      expect(parseRetryAfterMs({ "RETRY-AFTER": "900" })).toBe(600_000);
    });

    it("RFC 7231 HTTP-date 形式を現在時刻との差分へ変換し 0..600_000ms にクランプする (AC-MD-01)", () => {
      const fixedNow = () => Date.UTC(2026, 10, 28, 12, 0, 0);

      expect(
        parseRetryAfterMs(
          { "Retry-After": "Sat, 28 Nov 2026 12:00:12 GMT" },
          fixedNow,
        ),
      ).toBe(12_000);

      expect(
        parseRetryAfterMs(
          { "Retry-After": "Sat, 28 Nov 2026 12:05:00 GMT" },
          fixedNow,
        ),
      ).toBe(300_000);

      expect(
        parseRetryAfterMs(
          { "Retry-After": "Sat, 28 Nov 2026 12:20:00 GMT" },
          fixedNow,
        ),
      ).toBe(600_000);

      expect(
        parseRetryAfterMs(
          { "Retry-After": "Sat, 28 Nov 2026 11:59:50 GMT" },
          fixedNow,
        ),
      ).toBe(0);
    });

    it("負数や解析不能な文字列の場合は undefined を返す (AC-MD-01)", () => {
      expect(parseRetryAfterMs({ "Retry-After": "-5" })).toBeUndefined();
      expect(
        parseRetryAfterMs({ "Retry-After": "not-a-date" }),
      ).toBeUndefined();
    });
  });
});
