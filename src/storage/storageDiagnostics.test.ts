import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "../diagnostics/diagnosticLogger";
import { logStorageCorruption } from "./storageDiagnostics";

describe("logStorageCorruption", () => {
  beforeEach(() => {
    diagnosticLogger.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    diagnosticLogger.clear();
  });

  it("countが0以下または非有限数の場合はno-opとして警告を記録しないこと", () => {
    const logger = createDiagnosticLogger(10);

    for (const count of [0, -1, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      logStorageCorruption({
        logger,
        table: "volumes",
        count,
        reason: "invalid-record",
        action: "deleted",
      });
    }

    expect(logger.getEntries()).toEqual([]);
  });

  it("countが正の場合にDIロガーおよび既定diagnosticLoggerへstorageスコープでテーブル名・件数・理由・対処のみ記録すること", () => {
    const logger = createDiagnosticLogger(10);

    logStorageCorruption({
      logger,
      table: "series",
      count: 3,
      reason: "invalid-json",
      action: "skipped",
    });
    logStorageCorruption({
      logger,
      table: "zipIndexCache",
      count: 1,
      reason: "corrupt-entry",
      action: "deleted",
    });

    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=series, count=3, reason=invalid-json, action=skipped)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=zipIndexCache, count=1, reason=corrupt-entry, action=deleted)",
      }),
    ]);
    expect(logger.getEntries()[0]?.detail).toBeUndefined();
    expect(logger.getEntries()[1]?.detail).toBeUndefined();

    // logger 省略時は既定の diagnosticLogger へ記録されること
    logStorageCorruption({
      table: "syncMeta",
      count: 2,
      reason: "invalid-sync-meta",
      action: "deleted",
    });

    expect(diagnosticLogger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=syncMeta, count=2, reason=invalid-sync-meta, action=deleted)",
      }),
    ]);
  });
});
