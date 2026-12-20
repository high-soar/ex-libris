import { composeStories } from "@storybook/react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { INITIAL_METADATA_ENRICHMENT_SNAPSHOT } from "../../shared/sync/metadataEnrichmentStateStore";
import { MetadataProviderSection } from "./MetadataProviderSection";
import * as stories from "./MetadataProviderSection.stories";

const {
  KeylessDefault,
  ConfiguredMasked,
  Saving,
  FeedbackSaved,
  ErrorState,
  EnrichmentRunning,
  EnrichmentWithNotFound,
  EnrichmentCompleted,
} = composeStories(stories);

describe("MetadataProviderSection", () => {
  it("KeylessDefaultストーリーで公開書誌API説明・未設定バッジ・パスワード入力欄・空送信抑止を検証すること (AC-ST-10, AC-MD-09)", async () => {
    const user = userEvent.setup();
    const onChangeApiKeyInput = vi.fn();
    const onSaveApiKey = vi.fn();

    render(
      <KeylessDefault
        onChangeApiKeyInput={onChangeApiKeyInput}
        onSaveApiKey={onSaveApiKey}
      />,
    );

    const section = screen.getByTestId("metadata-provider-section");
    expect(section).toHaveClass("bg-slate-900", "border", "border-slate-800");
    expect(section).toHaveTextContent("NDL サーチ");
    expect(section).toHaveTextContent("AniList");
    expect(section).toHaveTextContent("Google Books");

    expect(screen.getByTestId("google-books-api-key-status")).toHaveTextContent(
      "未設定（キーレス）",
    );

    const input = screen.getByTestId("google-books-api-key-input");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    expect(input).toBeEnabled();

    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("キーを保存");
    expect(saveBtn).toHaveClass("touch-manipulation");

    expect(
      screen.queryByTestId("clear-google-books-api-key-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("metadata-settings-feedback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("metadata-settings-error"),
    ).not.toBeInTheDocument();

    await user.type(input, "A");
    expect(onChangeApiKeyInput).toHaveBeenCalledWith("A");

    // 空入力時のフォーム submit は onSaveApiKey を呼ばない
    const form = input.closest("form")!;
    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
    });
    fireEvent(form, submitEvent);
    expect(submitEvent.defaultPrevented).toBe(true);
    expect(onSaveApiKey).not.toHaveBeenCalled();
  });

  it("ConfiguredMaskedストーリーで設定済み（マスク保護）バッジ・削除ボタン・非空入力保存が動作すること (AC-ST-10, AC-MD-09)", async () => {
    const user = userEvent.setup();
    const onSaveApiKey = vi.fn();
    const onClearApiKey = vi.fn();

    render(
      <ConfiguredMasked
        apiKeyInput="AIzaSy-test-key"
        onSaveApiKey={onSaveApiKey}
        onClearApiKey={onClearApiKey}
      />,
    );

    expect(screen.getByTestId("google-books-api-key-status")).toHaveTextContent(
      "設定済み（マスク保護）",
    );

    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    expect(onSaveApiKey).toHaveBeenCalledTimes(1);

    const clearBtn = screen.getByTestId("clear-google-books-api-key-button");
    expect(clearBtn).toBeEnabled();
    expect(clearBtn).toHaveTextContent("キーを削除");
    expect(clearBtn).toHaveClass("touch-manipulation");
    await user.click(clearBtn);
    expect(onClearApiKey).toHaveBeenCalledTimes(1);
  });

  it("Savingストーリーで保存中表示かつ入力欄・保存ボタン・削除ボタンをすべて非活性化すること (AC-ST-06, AC-MD-09)", () => {
    const onSaveApiKey = vi.fn();
    render(<Saving onSaveApiKey={onSaveApiKey} />);

    const input = screen.getByTestId("google-books-api-key-input");
    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    const clearBtn = screen.getByTestId("clear-google-books-api-key-button");

    expect(input).toBeDisabled();
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("保存中...");
    expect(clearBtn).toBeDisabled();

    fireEvent.submit(input.closest("form")!);
    expect(onSaveApiKey).not.toHaveBeenCalled();
  });

  it("FeedbackSavedとErrorStateでフィードバック・role='alert'エラーを表示し、空文字時は非表示にすること (AC-ST-10, AC-MD-09)", () => {
    const { unmount: unmountFeedback } = render(<FeedbackSaved />);
    const feedback = screen.getByTestId("metadata-settings-feedback");
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback).toHaveTextContent(
      "Google Books API キーを端末ローカルに保存しました。",
    );
    unmountFeedback();

    const { unmount: unmountError } = render(<ErrorState />);
    const error = screen.getByTestId("metadata-settings-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent(
      "Google Books API キーの保存に失敗しました。",
    );
    unmountError();

    // 空文字の feedbackMessage / errorMessage は DOM に描画しない
    render(
      <MetadataProviderSection
        hasGoogleBooksApiKey={false}
        apiKeyInput="   "
        isSaving={false}
        feedbackMessage=""
        errorMessage=""
        enrichmentState={INITIAL_METADATA_ENRICHMENT_SNAPSHOT}
        syncPhase="idle"
        isBackBlocked={false}
        onChangeApiKeyInput={vi.fn()}
        onSaveApiKey={vi.fn()}
        onClearApiKey={vi.fn()}
        onRetryNotFoundMetadata={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("metadata-settings-feedback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("metadata-settings-error"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("save-google-books-api-key-button"),
    ).toBeDisabled();
  });

  it("書誌自動補完ストーリーおよび全7状態バッジ優先順位・内訳件数を正しく表示すること (AC-ST-11)", () => {
    const storyCases = [
      {
        Story: KeylessDefault,
        badge: "対象なし",
        counts: [
          "取得済み 0 / 0 作品",
          "待機 0 作品",
          "該当なし 0 作品",
          "ロック 0 作品",
        ],
        retryDisabled: true,
      },
      {
        Story: EnrichmentRunning,
        badge: "取得中",
        counts: [
          "取得済み 4 / 10 作品",
          "待機 5 作品",
          "該当なし 1 作品",
          "ロック 0 作品",
        ],
        retryDisabled: false,
      },
      {
        Story: EnrichmentWithNotFound,
        badge: "該当なしあり",
        counts: [
          "取得済み 6 / 10 作品",
          "待機 0 作品",
          "該当なし 3 作品",
          "ロック 1 作品",
        ],
        retryDisabled: false,
      },
      {
        Story: EnrichmentCompleted,
        badge: "完了",
        counts: [
          "取得済み 8 / 10 作品",
          "待機 0 作品",
          "該当なし 0 作品",
          "ロック 2 作品",
        ],
        retryDisabled: true,
      },
    ] as const;

    for (const c of storyCases) {
      const { unmount } = render(<c.Story />);
      expect(
        screen.getByTestId("settings-metadata-enrichment-status-badge"),
      ).toHaveTextContent(c.badge);
      const counts = screen.getByTestId("settings-metadata-enrichment-counts");
      for (const expectedText of c.counts) {
        expect(counts).toHaveTextContent(expectedText);
      }
      const retryBtn = screen.getByTestId(
        "settings-retry-not-found-metadata-button",
      );
      expect(retryBtn).toHaveTextContent("該当なし作品を再照会");
      expect(retryBtn).toHaveClass("touch-manipulation");
      if (c.retryDisabled) {
        expect(retryBtn).toBeDisabled();
      } else {
        expect(retryBtn).toBeEnabled();
      }
      unmount();
    }

    // 残りフェーズ（backoff / paused / idle）のバッジ優先順位も網羅検証
    const phaseCases = [
      { phase: "backoff" as const, expectedBadge: "バックオフ待機" },
      { phase: "paused" as const, expectedBadge: "一時停止中" },
      { phase: "idle" as const, expectedBadge: "待機中" },
    ];
    for (const pc of phaseCases) {
      const { unmount } = render(
        <MetadataProviderSection
          hasGoogleBooksApiKey={false}
          apiKeyInput=""
          isSaving={false}
          feedbackMessage={null}
          errorMessage={null}
          enrichmentState={{
            phase: pc.phase,
            totalCount: 5,
            resolvedCount: 2,
            pendingCount: 3,
            notFoundCount: 0,
            lockedCount: 0,
            activeSeriesId: null,
            pauseReasons: pc.phase === "paused" ? ["reader"] : [],
          }}
          syncPhase="idle"
          isBackBlocked={false}
          onChangeApiKeyInput={vi.fn()}
          onSaveApiKey={vi.fn()}
          onClearApiKey={vi.fn()}
          onRetryNotFoundMetadata={vi.fn()}
        />,
      );
      expect(
        screen.getByTestId("settings-metadata-enrichment-status-badge"),
      ).toHaveTextContent(pc.expectedBadge);
      unmount();
    }
  });

  it("該当なし作品再照会ボタンの活性条件とクリックコールバックを検証すること (AC-ST-11)", () => {
    const onRetryNotFoundMetadata = vi.fn();
    const { unmount } = render(
      <MetadataProviderSection
        hasGoogleBooksApiKey={false}
        apiKeyInput=""
        isSaving={false}
        feedbackMessage={null}
        errorMessage={null}
        enrichmentState={{
          phase: "idle",
          totalCount: 4,
          resolvedCount: 2,
          pendingCount: 0,
          notFoundCount: 2,
          lockedCount: 0,
          activeSeriesId: null,
          pauseReasons: [],
        }}
        syncPhase="idle"
        isBackBlocked={false}
        onChangeApiKeyInput={vi.fn()}
        onSaveApiKey={vi.fn()}
        onClearApiKey={vi.fn()}
        onRetryNotFoundMetadata={onRetryNotFoundMetadata}
      />,
    );

    const retryBtn = screen.getByTestId(
      "settings-retry-not-found-metadata-button",
    );
    expect(retryBtn).toBeEnabled();
    fireEvent.click(retryBtn);
    expect(onRetryNotFoundMetadata).toHaveBeenCalledTimes(1);
    unmount();

    // 非活性条件: notFoundCount === 0, syncPhase === "syncing", isBackBlocked === true
    const disabledCases = [
      { notFoundCount: 0, syncPhase: "idle" as const, isBackBlocked: false },
      { notFoundCount: 2, syncPhase: "syncing" as const, isBackBlocked: false },
      { notFoundCount: 2, syncPhase: "idle" as const, isBackBlocked: true },
    ];
    for (const dc of disabledCases) {
      const { unmount: uDisabled } = render(
        <MetadataProviderSection
          hasGoogleBooksApiKey={false}
          apiKeyInput=""
          isSaving={false}
          feedbackMessage={null}
          errorMessage={null}
          enrichmentState={{
            phase: "idle",
            totalCount: 4,
            resolvedCount: 4 - dc.notFoundCount,
            pendingCount: 0,
            notFoundCount: dc.notFoundCount,
            lockedCount: 0,
            activeSeriesId: null,
            pauseReasons: [],
          }}
          syncPhase={dc.syncPhase}
          isBackBlocked={dc.isBackBlocked}
          onChangeApiKeyInput={vi.fn()}
          onSaveApiKey={vi.fn()}
          onClearApiKey={vi.fn()}
          onRetryNotFoundMetadata={vi.fn()}
        />,
      );
      expect(
        screen.getByTestId("settings-retry-not-found-metadata-button"),
      ).toBeDisabled();
      uDisabled();
    }
  });

  it("isRestoringBackup=true時は入力欄・保存・削除・再照会を非活性化しsubmitを抑止すること", () => {
    const onSaveApiKey = vi.fn();
    render(
      <MetadataProviderSection
        hasGoogleBooksApiKey={true}
        apiKeyInput="AIzaSy-test-key"
        isSaving={false}
        feedbackMessage={null}
        errorMessage={null}
        enrichmentState={{
          phase: "idle",
          totalCount: 4,
          resolvedCount: 2,
          pendingCount: 0,
          notFoundCount: 2,
          lockedCount: 0,
          activeSeriesId: null,
          pauseReasons: [],
        }}
        syncPhase="idle"
        isBackBlocked={false}
        isRestoringBackup={true}
        onChangeApiKeyInput={vi.fn()}
        onSaveApiKey={onSaveApiKey}
        onClearApiKey={vi.fn()}
        onRetryNotFoundMetadata={vi.fn()}
      />,
    );

    const input = screen.getByTestId("google-books-api-key-input");
    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    const clearBtn = screen.getByTestId("clear-google-books-api-key-button");
    const retryBtn = screen.getByTestId(
      "settings-retry-not-found-metadata-button",
    );

    expect(input).toBeDisabled();
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("キーを保存");
    expect(clearBtn).toBeDisabled();
    expect(retryBtn).toBeDisabled();

    fireEvent.submit(input.closest("form")!);
    expect(onSaveApiKey).not.toHaveBeenCalled();
  });
});
