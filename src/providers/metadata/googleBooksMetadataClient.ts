import type { DiagnosticLogger } from "../../diagnostics/types";
import type { MetadataRequestController } from "./metadataRequestController";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataSearchQuery,
} from "./types";

export interface GoogleBooksMetadataClientOptions {
  readonly requestController: MetadataRequestController;
  readonly getApiKey?: () => Promise<string | null> | string | null;
  readonly logger?: DiagnosticLogger;
}

export class GoogleBooksMetadataClient implements MetadataProviderClient {
  readonly providerId = "google-books" as const;

  constructor(_options: GoogleBooksMetadataClientOptions) {}

  async search(
    _query: MetadataSearchQuery,
  ): Promise<readonly MetadataCandidate[]> {
    throw new Error("Not implemented");
  }
}
