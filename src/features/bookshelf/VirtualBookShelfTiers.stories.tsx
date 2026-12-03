import type { Meta, StoryObj } from "@storybook/react";
import {
  BOOK_SHELF_FOOTER_HEIGHT_PX,
  computeBookShelfTierHeightPx,
  computeVirtualShelfWindow,
} from "../../shared/bookshelf/virtualShelfMath";
import type {
  CoverStatus,
  ReadStatus,
  VolumeRecord,
} from "../../storage/types";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";
import { VirtualBookShelfTiers } from "./VirtualBookShelfTiers";

function createDeterministicCoverBlob(
  accent: string,
  titleLabel: string,
): Blob {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280" viewBox="0 0 200 280">',
    `<rect width="200" height="280" fill="#111827"/>`,
    `<rect x="12" y="16" width="176" height="248" rx="8" fill="${accent}" opacity="0.22" stroke="${accent}" stroke-width="2"/>`,
    `<text x="100" y="132" text-anchor="middle" fill="#f8fafc" font-family="DejaVu Sans, sans-serif" font-size="18" font-weight="bold">${titleLabel}</text>`,
    "</svg>",
  ].join("");
  return new Blob([svg], { type: "image/svg+xml" });
}

const SAMPLE_COVER_A = createDeterministicCoverBlob("#d9a05b", "EXLIBRIS");
const SAMPLE_COVER_B = createDeterministicCoverBlob("#38bdf8", "ARCHIVE");

function createSampleVolume(params: {
  readonly id: string;
  readonly seriesId: string;
  readonly volumeLabel: string;
  readonly coverStatus?: CoverStatus;
  readonly coverBlob?: Blob | null;
}): VolumeRecord {
  return {
    id: params.id,
    seriesId: params.seriesId,
    volumeNumber: 1,
    volumeLabel: params.volumeLabel,
    rawFileName: `${params.seriesId}-01.cbz`,
    driveFileId: `drive-${params.id}`,
    parentFolderId: "folder-1",
    rootFolderId: "root-manga",
    fileSize: 32_000_000,
    md5Checksum: `md5-${params.id}`,
    driveModifiedTime: 1_730_000_000_000,
    coverBlob: params.coverBlob ?? null,
    coverStatus: params.coverStatus ?? "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
  };
}

function createSeriesItem(params: {
  readonly seriesId: string;
  readonly title: string;
  readonly volumeCount: number;
  readonly completedCount: number;
  readonly readStatus: ReadStatus;
  readonly quickLaunchProgressPercent: number | null;
  readonly coverStatus?: CoverStatus;
  readonly coverBlob?: Blob | null;
}): BookshelfSeriesCardItem {
  const repVol = createSampleVolume({
    id: `vol-${params.seriesId}-1`,
    seriesId: params.seriesId,
    volumeLabel: "第1巻",
    coverStatus: params.coverStatus,
    coverBlob: params.coverBlob,
  });
  return {
    seriesId: params.seriesId,
    title: params.title,
    titleReading: params.title,
    authors: ["サンプル著者"],
    publisher: "サンプル出版",
    label: "サンプルコミックス",
    tags: ["ファンタジー"],
    rootFolderIds: ["root-manga"],
    volumeCount: params.volumeCount,
    completedCount: params.completedCount,
    readStatus: params.readStatus,
    lastReadAt: params.readStatus === "unread" ? null : 1_730_500_000_000,
    latestVolumeAddedAt: 1_730_100_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: repVol,
    quickLaunchVolume: repVol,
    quickLaunchVolumeId: repVol.id,
    quickLaunchKind:
      params.readStatus === "reading"
        ? "continue"
        : params.readStatus === "completed"
          ? "reread"
          : "start",
    quickLaunchProgressPercent: params.quickLaunchProgressPercent,
    quickLaunchLabel:
      params.readStatus === "reading"
        ? "続きを読む (第1巻)"
        : params.readStatus === "completed"
          ? "最初から読む"
          : "読む (第1巻)",
    volumeCountByRootFolderId: { "root-manga": params.volumeCount },
  };
}

const SAMPLE_ITEMS: readonly BookshelfSeriesCardItem[] = [
  createSeriesItem({
    seriesId: "series-frieren",
    title: "葬送のフリーレン",
    volumeCount: 12,
    completedCount: 5,
    readStatus: "reading",
    quickLaunchProgressPercent: 64,
    coverStatus: "ready",
    coverBlob: SAMPLE_COVER_A,
  }),
  createSeriesItem({
    seriesId: "series-akira",
    title: "AKIRA",
    volumeCount: 6,
    completedCount: 6,
    readStatus: "completed",
    quickLaunchProgressPercent: null,
    coverStatus: "ready",
    coverBlob: SAMPLE_COVER_B,
  }),
  createSeriesItem({
    seriesId: "series-dungeon",
    title: "ダンジョン飯",
    volumeCount: 14,
    completedCount: 0,
    readStatus: "unread",
    quickLaunchProgressPercent: null,
    coverStatus: "pending",
  }),
  createSeriesItem({
    seriesId: "series-atelier",
    title: "とんがり帽子のアトリエ（長大タイトル表示確認用）",
    volumeCount: 13,
    completedCount: 4,
    readStatus: "reading",
    quickLaunchProgressPercent: null,
    coverStatus: "error",
  }),
  createSeriesItem({
    seriesId: "series-witch",
    title: "魔女と野獣",
    volumeCount: 10,
    completedCount: 10,
    readStatus: "completed",
    quickLaunchProgressPercent: null,
    coverStatus: "pending",
  }),
  createSeriesItem({
    seriesId: "series-houseki",
    title: "宝石の国",
    volumeCount: 13,
    completedCount: 0,
    readStatus: "unread",
    quickLaunchProgressPercent: null,
    coverStatus: "pending",
  }),
  createSeriesItem({
    seriesId: "series-yotsuba",
    title: "よつばと！",
    volumeCount: 15,
    completedCount: 8,
    readStatus: "reading",
    quickLaunchProgressPercent: 30,
    coverStatus: "pending",
  }),
  createSeriesItem({
    seriesId: "series-blamed",
    title: "BLAME!",
    volumeCount: 10,
    completedCount: 10,
    readStatus: "completed",
    quickLaunchProgressPercent: null,
    coverStatus: "error",
  }),
];

const THREE_COL_WINDOW = computeVirtualShelfWindow({
  totalItemCount: SAMPLE_ITEMS.length,
  columns: 3,
  tierHeightPx: computeBookShelfTierHeightPx(340, 3),
  scrollTop: 0,
  viewportHeightPx: 900,
  overscanTiers: 2,
  footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
});

const FOUR_COL_WINDOW = computeVirtualShelfWindow({
  totalItemCount: SAMPLE_ITEMS.length,
  columns: 4,
  tierHeightPx: computeBookShelfTierHeightPx(620, 4),
  scrollTop: 0,
  viewportHeightPx: 900,
  overscanTiers: 2,
  footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
});

const MID_SCROLL_WINDOW = computeVirtualShelfWindow({
  totalItemCount: SAMPLE_ITEMS.length,
  columns: 3,
  tierHeightPx: computeBookShelfTierHeightPx(340, 3),
  scrollTop: 0,
  viewportHeightPx: 150,
  overscanTiers: 0,
  footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
});

const meta: Meta<typeof VirtualBookShelfTiers> = {
  title: "Bookshelf/VirtualBookShelfTiers",
  component: VirtualBookShelfTiers,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div
        className="min-h-screen bg-[#10151f] text-slate-100"
        style={
          {
            "--wing-accent": "#d9a05b",
            "--wing-light": "rgba(255, 198, 128, 0.17)",
          } as React.CSSProperties
        }
      >
        <div className="mx-auto max-w-2xl overflow-hidden border-x border-slate-800">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    items: SAMPLE_ITEMS,
    virtualWindow: FOUR_COL_WINDOW,
    warpHighlightSeriesId: null,
    onSelectSeries: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof VirtualBookShelfTiers>;

/** タブレット縦向け 4 列木製棚板平置き表示（最下段マーカー含む） */
export const FourColumns: Story = {
  name: "4列平置き木製棚板",
};

/** スマホ縦向け 3 列木製棚板平置き表示 */
export const ThreeColumns: Story = {
  name: "3列平置き木製棚板",
  args: {
    virtualWindow: THREE_COL_WINDOW,
  },
};

/** 検索「棚へ →」ワープ到着時の真鍮ハイライト枠表示 */
export const WithWarpHighlight: Story = {
  name: "ワープ到着ハイライト強調",
  args: {
    virtualWindow: FOUR_COL_WINDOW,
    warpHighlightSeriesId: "series-akira",
  },
};

/** 仮想化スクロール途中（最下段未到達のため末尾マーカー非表示） */
export const MidScrollVirtualized: Story = {
  name: "仮想化スクロール途中（末尾マーカー非表示）",
  args: {
    virtualWindow: MID_SCROLL_WINDOW,
  },
};
