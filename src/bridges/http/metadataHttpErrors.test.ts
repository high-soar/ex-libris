import { describe, expect, it } from "vitest";
import {
  DEFAULT_METADATA_HTTP_TIMEOUT_MS,
  MAX_RETRY_AFTER_MS,
  MetadataHttpError,
  parseRetryAfterMs,
} from "./metadataHttpErrors";

describe("metadataHttpErrors", () => {
  describe("MetadataHttpError", () => {
    it("既定タイムアウトとRetry-After上限の定数を提供する (AC-MD-01)", () => {
      expect(DEFAULT_METADATA_HTTP_TIMEOUT_MS).toBe(10_000);
      expect(MAX_RETRY_AFTER_MS).toBe(30_000);
    });

    it("message と url に含まれる API キーやトークンを [REDACTED] にマスクして保持する (AC-MD-06)", () => {
      const error = new MetadataHttpError(
        "RATE_LIMITED",
        "Request failed for https://www.googleapis.com/books/v1/volumes?q=test&key=AIzaSecretKey123 with Bearer ya29.secret_token",
        {
          httpStatus: 429,
          retryAfterMs: 5_000,
          url: "https://www.googleapis.com/books/v1/volumes?q=test&key=AIzaSecretKey123",
        },
      );

      expect(error.name).toBe("MetadataHttpError");
      expect(error.code).toBe("RATE_LIMITED");
      expect(error.httpStatus).toBe(429);
      expect(error.retryAfterMs).toBe(5_000);
      expect(error.isRetryable).toBe(true);
      expect(error.url).toBe(
        "https://www.googleapis.com/books/v1/volumes?q=test&key=[REDACTED]",
      );
      expect(error.message).not.toContain("AIzaSecretKey123");
      expect(error.message).not.toContain("ya29.secret_token");
      expect(error.message).toContain("key=[REDACTED]");
      expect(error.message).toContain("Bearer [REDACTED]");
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

    it("大文字小文字を区別せず非負整数秒数をミリ秒へ変換し 0..30_000ms にクランプする (AC-MD-01)", () => {
      expect(parseRetryAfterMs({ "retry-after": "0" })).toBe(0);
      expect(parseRetryAfterMs({ "Retry-After": "5" })).toBe(5_000);
      expect(parseRetryAfterMs({ "RETRY-AFTER": "120" })).toBe(30_000);
    });

    it("RFC 7231 HTTP-date 形式を現在時刻との差分へ変換し 0..30_000ms にクランプする (AC-MD-01)", () => {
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
      ).toBe(30_000);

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
