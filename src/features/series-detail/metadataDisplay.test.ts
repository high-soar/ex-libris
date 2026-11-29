import { describe, expect, it } from "vitest";
import {
  METADATA_PROVIDER_LABELS,
  formatPublisherAndLabel,
  getPublicationStatusDisplay,
} from "./metadataDisplay";

describe("metadataDisplay", () => {
  it("公開書誌プロバイダの表示ラベルを定義している", () => {
    expect(METADATA_PROVIDER_LABELS).toEqual({
      ndl: "NDL",
      anilist: "AniList",
      "google-books": "Google Books",
    });
  });

  it("連載状況に応じてバッジ表示情報を返し、unknown時はnullを返す", () => {
    expect(getPublicationStatusDisplay("ongoing")).toEqual({
      label: "連載中",
      badgeClassName:
        "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    });
    expect(getPublicationStatusDisplay("completed")).toEqual({
      label: "完結",
      badgeClassName: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    });
    expect(getPublicationStatusDisplay("unknown")).toBeNull();
  });

  it("出版社とレーベルを非空要素のみで '/' 連結する", () => {
    expect(formatPublisherAndLabel("KADOKAWA", "ハルタコミックス")).toBe(
      "KADOKAWA / ハルタコミックス",
    );
    expect(formatPublisherAndLabel("KADOKAWA", "")).toBe("KADOKAWA");
    expect(formatPublisherAndLabel(null, "ハルタコミックス")).toBe(
      "ハルタコミックス",
    );
    expect(formatPublisherAndLabel(null, null)).toBe("");
    expect(formatPublisherAndLabel("   ", "  ")).toBe("");
  });
});
