import type { Meta, StoryObj } from "@storybook/react";
import type {
  MergedMetadataCandidate,
  MetadataProviderSearchError,
} from "../../providers/metadata/types";
import { MetadataSearchModal } from "./MetadataSearchModal";

const SAMPLE_CANDIDATES: readonly MergedMetadataCandidate[] = [
  {
    groupKey: "ダンジョン飯",
    sources: ["ndl", "anilist", "google-books"],
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "KADOKAWA",
    label: "ハルタコミックス",
    tags: ["ファンタジー", "グルメ", "アクション"],
    synopsis:
      "妹を救うため、迷宮の魔物を調理して食べながら踏破するグルメファンタジー。",
    publicationStatus: "completed",
    knownTotalVolumes: 14,
    externalIds: {
      ndlId: "026000001",
      anilistId: "86082",
      googleBooksId: "gb-dungeon-01",
    },
  },
  {
    groupKey: "ダンジョン飯 ワールドガイド 冒険者バイブル",
    sources: ["ndl"],
    title: "ダンジョン飯 ワールドガイド 冒険者バイブル",
    titleReading: "だんじょんめしわーるどがいど",
    authors: ["九井諒子"],
    publisher: "KADOKAWA",
    label: "ハルタコミックス",
    tags: [],
    synopsis: null,
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {
      ndlId: "031000002",
    },
  },
];

const PARTIAL_ERRORS: readonly MetadataProviderSearchError[] = [
  {
    provider: "google-books",
    code: "RATE_LIMITED",
    message: "Google Books API のクォータ上限に達しました",
    isRetryable: false,
  },
];

const meta: Meta<typeof MetadataSearchModal> = {
  title: "SeriesDetail/MetadataSearchModal",
  component: MetadataSearchModal,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    isOpen: true,
    titleQuery: "ダンジョン飯",
    authorQuery: "九井諒子",
    candidates: [],
    providerErrors: [],
    hasSearched: false,
    isSearching: false,
    isApplying: false,
    errorMessage: null,
    onChangeTitleQuery: () => {},
    onChangeAuthorQuery: () => {},
    onSearch: () => {},
    onApplyCandidate: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof MetadataSearchModal>;

/** モーダルを開いた直後の検索入力フォーム状態 */
export const InitialPrompt: Story = {
  name: "初期状態（検索前）",
};

/** 3 API 統合候補カード一覧の表示状態 */
export const WithCandidates: Story = {
  name: "候補一覧表示",
  args: {
    hasSearched: true,
    candidates: SAMPLE_CANDIDATES,
  },
};

/** 一部プロバイダ失敗の控えめな警告を伴う候補一覧表示 */
export const PartialProviderError: Story = {
  name: "一部プロバイダ失敗警告付き",
  args: {
    hasSearched: true,
    candidates: [SAMPLE_CANDIDATES[1]!],
    providerErrors: PARTIAL_ERRORS,
  },
};

/** 検索結果 0 件の空案内表示 */
export const EmptyResults: Story = {
  name: "検索結果0件",
  args: {
    titleQuery: "該当しない書誌タイトル",
    authorQuery: "",
    hasSearched: true,
    candidates: [],
  },
};

/** 3 API 並列検索中のスピナー・ボタン非活性状態 */
export const Searching: Story = {
  name: "検索中",
  args: {
    hasSearched: true,
    isSearching: true,
  },
};

/** 候補適用中の保存中状態（閉鎖・ボタン抑止） */
export const Applying: Story = {
  name: "候補適用中（閉鎖不可）",
  args: {
    hasSearched: true,
    candidates: SAMPLE_CANDIDATES,
    isApplying: true,
  },
};

/** 検索または候補適用に失敗したエラー通知状態 */
export const ErrorState: Story = {
  name: "エラー状態",
  args: {
    hasSearched: true,
    errorMessage:
      "書誌候補の検索に失敗しました。通信環境を確認して再試行してください。",
  },
};

/** モーダル非表示状態 */
export const Closed: Story = {
  name: "非表示",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
