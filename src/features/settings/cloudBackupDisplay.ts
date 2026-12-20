import type { CloudBackupCounts } from "../../providers/sync/types";

/** バックアップ件数（Tombstone 込み全 7 種）を表示ラベル配列へ整形する */
export function formatCloudBackupCountLabels(
  counts: CloudBackupCounts,
): readonly string[] {
  return [
    `登録フォルダ ${counts.roots} 件`,
    `作品 ${counts.series} 件`,
    `巻 ${counts.volumes} 冊`,
    `進捗 ${counts.progress} 件`,
    `棚 ${counts.collections} 件`,
    `棚所属 ${counts.seriesCollections} 件`,
    `しおり ${counts.bookmarks} 件`,
  ];
}
