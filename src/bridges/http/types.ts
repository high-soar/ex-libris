export type MetadataHttpMethod = "GET" | "POST";

export interface MetadataHttpRequest {
  readonly url: string;
  readonly method: MetadataHttpMethod;
  readonly headers?: Readonly<Record<string, string>>;
  /** POST 時の JSON 文字列ボディ */
  readonly body?: string;
  /** 接続・読取タイムアウト（ms、既定 10_000） */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /**
   * true の場合、HTTP クライアント自身による個別失敗診断ログ出力を抑止し、
   * 上位 MetadataRequestController の集約ログに委譲する（既定 false）。
   */
  readonly suppressErrorLog?: boolean;
}

export interface MetadataHttpResponse {
  readonly status: number;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** テキスト正規化済みのレスポンス本体（XML / JSON 文字列） */
  readonly bodyText: string;
}

export type MetadataHttpErrorCode =
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "CLIENT_ERROR"
  | "NETWORK_ERROR"
  | "ABORTED";

export interface MetadataHttpClient {
  request(options: MetadataHttpRequest): Promise<MetadataHttpResponse>;
}
