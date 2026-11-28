import type {
  MetadataHttpClient,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "./types";

export interface MockMetadataHttpRouteResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly bodyText?: string;
  readonly delayMs?: number;
  readonly error?: Error;
}

export type MockMetadataHttpHandler =
  | MockMetadataHttpRouteResponse
  | ((
      request: MetadataHttpRequest,
    ) =>
      MockMetadataHttpRouteResponse | Promise<MockMetadataHttpRouteResponse>);

export class MockMetadataHttpClient implements MetadataHttpClient {
  setResponse(
    _matcher: string | RegExp,
    _handler: MockMetadataHttpHandler,
  ): void {
    // stub
  }

  getRequests(): readonly MetadataHttpRequest[] {
    return [];
  }

  reset(): void {
    // stub
  }

  async request(_options: MetadataHttpRequest): Promise<MetadataHttpResponse> {
    throw new Error("Not implemented");
  }
}
