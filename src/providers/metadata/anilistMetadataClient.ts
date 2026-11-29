import type { DiagnosticLogger } from "../../diagnostics/types";
import type { MetadataRequestController } from "./metadataRequestController";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataSearchQuery,
} from "./types";

export interface AnilistMetadataClientOptions {
  readonly requestController: MetadataRequestController;
  readonly logger?: DiagnosticLogger;
}

export class AnilistMetadataClient implements MetadataProviderClient {
  readonly providerId = "anilist" as const;

  constructor(_options: AnilistMetadataClientOptions) {}

  async search(
    _query: MetadataSearchQuery,
  ): Promise<readonly MetadataCandidate[]> {
    throw new Error("Not implemented");
  }
}
