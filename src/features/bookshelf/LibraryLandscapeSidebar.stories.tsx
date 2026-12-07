import type { Meta, StoryObj } from "@storybook/react";
import {
  LibraryLandscapeSidebar,
  type LibraryLandscapeSidebarStackItem,
} from "./LibraryLandscapeSidebar";

const L1_ITEMS: readonly LibraryLandscapeSidebarStackItem[] = [
  { id: "reading-desk", title: "閲覧デスク", badgeLabel: "12" },
  { id: "title-kana", title: "タイトル五十音書架", badgeLabel: "5棚" },
  { id: "genre", title: "ジャンル書架", badgeLabel: "4棚" },
  { id: "author", title: "著者別書架", badgeLabel: "6棚" },
  { id: "label", title: "レーベル書架", badgeLabel: "3棚" },
  { id: "my-shelves", title: "マイ書架", badgeLabel: "2棚" },
];

const L2_ITEMS: readonly LibraryLandscapeSidebarStackItem[] = [
  { id: "genre:ファンタジー", title: "ファンタジー", badgeLabel: "8" },
  { id: "genre:SF", title: "SF", badgeLabel: "5" },
  { id: "genre:ミステリー", title: "ミステリー", badgeLabel: "3" },
  { id: "genre:日常", title: "日常", badgeLabel: "4" },
];

const meta: Meta<typeof LibraryLandscapeSidebar> = {
  title: "Bookshelf/LibraryLandscapeSidebar",
  component: LibraryLandscapeSidebar,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="flex h-[390px] w-full bg-[#0b0f17] text-slate-100">
        <Story />
        <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
          3D 書架ステージ領域
        </div>
      </div>
    ),
  ],
  args: {
    wingIcon: "🏛️",
    wingName: "少年漫画館",
    items: L1_ITEMS,
    activeStackId: "reading-desk",
    prefersReducedMotion: false,
    canSync: true,
    isSyncing: false,
    canSearch: true,
    hasActiveFilter: false,
    canToggleSecretMode: false,
    showSecretModeBanner: false,
    onReturnToEntrance: () => {},
    onOpenSearch: () => {},
    onSyncDrive: () => {},
    onOpenSettings: () => {},
    onToggleSecretMode: () => {},
    onHideSecretMode: () => {},
    onRiseToWingRoot: () => {},
    onRiseToL1: () => {},
    onSelectStack: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryLandscapeSidebar>;

/** L1 大書架滞在時の標準サイドバー表示 */
export const L1Default: Story = {
  name: "L1 通常表示",
};

/** L2 詳細棚ダイブ時のサイドバー表示（館ルート復帰・親L1名・↑上へ・L2棚一覧） */
export const L2Dive: Story = {
  name: "L2 ダイブ表示",
  args: {
    activeL1Title: "ジャンル書架",
    activeL2Title: "SF",
    items: L2_ITEMS,
    activeStackId: "genre:SF",
  },
};

/** シークレットモード表示中のコンパクトステータスバー付きサイドバー */
export const SecretModeVisible: Story = {
  name: "シークレット表示中",
  args: {
    wingIcon: "🔒",
    wingName: "秘密の書庫",
    canToggleSecretMode: true,
    showSecretModeBanner: true,
  },
};

/** 検索フィルタ適用中かつ Drive 同期実行中のサイドバー表示 */
export const FilterActiveAndSyncing: Story = {
  name: "フィルタ適用・同期中",
  args: {
    hasActiveFilter: true,
    isSyncing: true,
    canSync: true,
    canSearch: true,
  },
};
