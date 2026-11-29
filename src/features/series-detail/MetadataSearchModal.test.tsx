import { composeStories } from "@storybook/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MergedMetadataCandidate } from "../../providers/metadata/types";
import { MetadataSearchModal } from "./MetadataSearchModal";
import * as stories from "./MetadataSearchModal.stories";

const {
  InitialPrompt,
  WithCandidates,
  PartialProviderError,
  EmptyResults,
  Searching,
  Applying,
  ErrorState,
  Closed,
} = composeStories(stories);

describe("MetadataSearchModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーでは何も描画しないこと (AC-SD-09, AC-SD-11)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(screen.queryByTestId("metadata-search-modal")).toBeNull();
    expect(screen.queryByTestId("metadata-search-backdrop")).toBeNull();
  });

  it("InitialPromptストーリーで入力変更・空白時検索抑止・検索送信・閉鎖(閉じる/背景/Escape)が動作すること (AC-SD-09, AC-SD-11)", async () => {
    const user = userEvent.setup();
    const onChangeTitleQuery = vi.fn();
    const onChangeAuthorQuery = vi.fn();
    const onSearch = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <InitialPrompt
        onChangeTitleQuery={onChangeTitleQuery}
        onChangeAuthorQuery={onChangeAuthorQuery}
        onSearch={onSearch}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByTestId("metadata-search-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-label", "書誌候補を再検索");
    expect(
      screen.getByTestId("metadata-search-initial-prompt"),
    ).toBeInTheDocument();

    const titleInput = screen.getByTestId("metadata-search-title-input");
    const authorInput = screen.getByTestId("metadata-search-author-input");
    const submitBtn = screen.getByTestId("metadata-search-submit-button");
    expect(titleInput).toHaveValue("ダンジョン飯");
    expect(authorInput).toHaveValue("九井諒子");
    expect(submitBtn).toBeEnabled();

    await user.type(titleInput, "！");
    expect(onChangeTitleQuery).toHaveBeenCalled();

    await user.type(authorInput, "さん");
    expect(onChangeAuthorQuery).toHaveBeenCalled();

    await user.click(submitBtn);
    expect(onSearch).toHaveBeenCalledTimes(1);

    // タイトル空白時は検索ボタン非活性かつフォーム送信しても onSearch されないこと
    onSearch.mockClear();
    rerender(
      <InitialPrompt titleQuery="   " onSearch={onSearch} onClose={onClose} />,
    );
    expect(screen.getByTestId("metadata-search-submit-button")).toBeDisabled();
    fireEvent.submit(screen.getByTestId("metadata-search-form"));
    expect(onSearch).not.toHaveBeenCalled();

    // 閉じるボタン・背景クリック・Escape キーで onClose が呼ばれること
    await user.click(screen.getByTestId("close-metadata-search-button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("metadata-search-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("WithCandidates・PartialProviderError・EmptyResultsストーリーで候補表示・抜粋・適用および部分警告/0件案内を描画すること (AC-SD-09)", async () => {
    const user = userEvent.setup();
    const onApplyCandidate = vi.fn();

    const longSynopsisCandidate: MergedMetadataCandidate = {
      ...WithCandidates.args.candidates![0]!,
      groupKey: "長文あらすじ作品",
      title: "長文あらすじ作品",
      titleReading: null,
      authors: [],
      publisher: null,
      label: null,
      tags: [],
      publicationStatus: "ongoing",
      knownTotalVolumes: 5,
      synopsis: "あ".repeat(120),
    };

    const { unmount: unmountCandidates } = render(
      <WithCandidates
        candidates={[...WithCandidates.args.candidates!, longSynopsisCandidate]}
        onApplyCandidate={onApplyCandidate}
      />,
    );

    const items = screen.getAllByTestId("metadata-search-candidate-item");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText("NDL")).toBeInTheDocument();
    expect(within(items[0]).getByText("AniList")).toBeInTheDocument();
    expect(within(items[0]).getByText("Google Books")).toBeInTheDocument();
    expect(within(items[0]).getByText("完結")).toBeInTheDocument();
    expect(within(items[0]).getByText("既刊 14 巻")).toBeInTheDocument();
    expect(within(items[0]).getByText("ファンタジー")).toBeInTheDocument();
    expect(within(items[2]).getByText("連載中")).toBeInTheDocument();
    expect(within(items[2]).getByText("既刊 5 巻")).toBeInTheDocument();
    expect(
      within(items[2]).getByText(`${"あ".repeat(100)}…`),
    ).toBeInTheDocument();

    await user.click(
      within(items[0]).getByTestId("metadata-search-apply-button"),
    );
    expect(onApplyCandidate).toHaveBeenCalledWith(
      WithCandidates.args.candidates![0],
    );
    unmountCandidates();

    const { unmount: unmountPartial } = render(<PartialProviderError />);
    const warning = screen.getByTestId("metadata-search-partial-warning");
    expect(warning).toHaveTextContent("Google Books");
    expect(
      screen.getAllByTestId("metadata-search-candidate-item"),
    ).toHaveLength(1);
    unmountPartial();

    render(<EmptyResults />);
    expect(screen.getByTestId("metadata-search-empty")).toBeInTheDocument();
  });

  it("Searching中は検索入力・送信のみ抑止して閉鎖(閉じる/Escape/背景クリック)を許可し、Applying中は全閉鎖・操作を抑止し、ErrorStateでエラー表示を行うこと (AC-SD-09, AC-SD-11, AC-SD-12)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSearch = vi.fn();
    const onApplyCandidate = vi.fn();

    const { unmount: unmountSearching } = render(
      <Searching onClose={onClose} onSearch={onSearch} />,
    );
    expect(screen.getByTestId("metadata-search-loading")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByTestId("metadata-search-title-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-search-author-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-search-submit-button")).toBeDisabled();
    expect(screen.getByTestId("close-metadata-search-button")).toBeEnabled();
    expect(
      screen.getByTestId("metadata-search-submit-button"),
    ).toHaveTextContent("検索中...");

    fireEvent.submit(screen.getByTestId("metadata-search-form"));
    expect(onSearch).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("close-metadata-search-button"));
    await user.click(screen.getByTestId("metadata-search-backdrop"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
    unmountSearching();

    onClose.mockClear();
    const { unmount: unmountApplying } = render(
      <Applying onClose={onClose} onApplyCandidate={onApplyCandidate} />,
    );
    expect(screen.getByTestId("metadata-search-title-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-search-author-input")).toBeDisabled();
    expect(screen.getByTestId("close-metadata-search-button")).toBeDisabled();
    expect(screen.getByTestId("metadata-search-submit-button")).toBeDisabled();
    const applyBtns = screen.getAllByTestId("metadata-search-apply-button");
    expect(applyBtns[0]).toBeDisabled();
    expect(applyBtns[0]).toHaveTextContent("適用中...");

    await user.click(screen.getByTestId("metadata-search-backdrop"));
    fireEvent.keyDown(window, { key: "Escape" });
    await user.click(applyBtns[0]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onApplyCandidate).not.toHaveBeenCalled();
    unmountApplying();

    render(<ErrorState />);
    const alert = screen.getByTestId("metadata-search-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("書誌候補の検索に失敗しました");
    expect(screen.queryByTestId("metadata-search-empty")).toBeNull();
  });

  it("モーダル開閉時のuseModalFocusTrapフォーカス捕捉・Tab循環・fallbackFocusRef復帰が動作すること (AC-SD-11)", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const fallbackRef = { current: trigger };
    const { rerender } = render(
      <MetadataSearchModal
        isOpen={true}
        titleQuery="ダンジョン飯"
        authorQuery=""
        candidates={[]}
        providerErrors={[]}
        hasSearched={false}
        isSearching={false}
        isApplying={false}
        errorMessage=""
        fallbackFocusRef={fallbackRef}
        onChangeTitleQuery={vi.fn()}
        onChangeAuthorQuery={vi.fn()}
        onSearch={vi.fn()}
        onApplyCandidate={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByTestId("metadata-search-modal");
    const closeBtn = screen.getByTestId("close-metadata-search-button");
    const submitBtn = screen.getByTestId("metadata-search-submit-button");
    expect(dialog).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(closeBtn);

    const shiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      cancelable: true,
    });
    document.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(submitBtn);

    const forwardTab = new KeyboardEvent("keydown", {
      key: "Tab",
      cancelable: true,
    });
    document.dispatchEvent(forwardTab);
    expect(forwardTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeBtn);

    rerender(
      <MetadataSearchModal
        isOpen={false}
        titleQuery="ダンジョン飯"
        authorQuery=""
        candidates={[]}
        providerErrors={[]}
        hasSearched={false}
        isSearching={false}
        isApplying={false}
        errorMessage={null}
        fallbackFocusRef={fallbackRef}
        onChangeTitleQuery={vi.fn()}
        onChangeAuthorQuery={vi.fn()}
        onSearch={vi.fn()}
        onApplyCandidate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
  });
});
