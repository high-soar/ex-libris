import type { MetadataProviderId } from "../../providers/metadata/types";
import type { PublicationStatus } from "../../storage/types";

export interface PublicationStatusDisplay {
  readonly label: string;
  readonly badgeClassName: string;
}

export const METADATA_PROVIDER_LABELS: Readonly<
  Record<MetadataProviderId, string>
> = {
  ndl: "NDL",
  anilist: "AniList",
  "google-books": "Google Books",
};

export function getPublicationStatusDisplay(
  status: PublicationStatus,
): PublicationStatusDisplay | null {
  if (status === "ongoing") {
    return {
      label: "連載中",
      badgeClassName:
        "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    };
  }
  if (status === "completed") {
    return {
      label: "完結",
      badgeClassName: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    };
  }
  return null;
}

export function formatPublisherAndLabel(
  publisher: string | null,
  label: string | null,
): string {
  return [publisher?.trim() ?? "", label?.trim() ?? ""]
    .filter((part) => part.length > 0)
    .join(" / ");
}
