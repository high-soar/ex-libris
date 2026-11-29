import type { MetadataRequestController } from "./metadataRequestController";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataSearchQuery,
} from "./types";

export interface NdlMetadataClientOptions {
  readonly requestController: MetadataRequestController;
}

export class NdlMetadataClient implements MetadataProviderClient {
  readonly providerId = "ndl" as const;

  constructor(_options: NdlMetadataClientOptions) {}

  async search(
    _query: MetadataSearchQuery,
  ): Promise<readonly MetadataCandidate[]> {
    throw new Error("Not implemented");
  }
}
