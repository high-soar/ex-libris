import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  MetadataHttpClient,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "./types";

export interface CapacitorMetadataHttpClientOptions {
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
}

export class CapacitorMetadataHttpClient implements MetadataHttpClient {
  constructor(_options?: CapacitorMetadataHttpClientOptions) {}

  async request(_options: MetadataHttpRequest): Promise<MetadataHttpResponse> {
    throw new Error("Not implemented");
  }
}
