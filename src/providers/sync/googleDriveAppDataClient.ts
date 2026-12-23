import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type {
  GetAccessTokenOptions,
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { isAbortError } from "../../engine/zip/errors";
import {
  type SleepFn,
  isRecord,
  throwIfAborted,
} from "../gdrive/driveHttpClient";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
import {
  BACKUP_APP_PROPERTY_TYPE,
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_MIME_TYPE,
  type CloudBackupCounts,
  type CloudBackupKind,
  type CloudBackupMetadata,
  type DriveAppDataClient,
  type UploadBackupInput,
} from "./types";

const DRIVE_FILES_LIST_URL =
  "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=100&orderBy=createdTime%20desc&q=trashed%3Dfalse&fields=nextPageToken,files(id,name,size,createdTime,modifiedTime,appProperties)";
const DRIVE_FILES_UPLOAD_URL =
  "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime,modifiedTime,appProperties";
const DRIVE_FILES_BASE_URL = "https://www.googleapis.com/drive/v3/files";

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_MAX_LIST_PAGES = 10;
const NON_NEGATIVE_INT_PATTERN = /^\d+$/;
const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const RATE_LIMIT_REASONS: ReadonlySet<string> = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
]);

export interface GoogleDriveAppDataClientOptions {
  readonly authBridge: GoogleAuthBridge;
  readonly fetchFn?: typeof fetch;
  readonly logger?: DiagnosticLogger;
  readonly maxRetries?: number;
  readonly baseBackoffMs?: number;
  readonly maxListPages?: number;
  readonly sleepFn?: SleepFn;
  readonly boundaryGenerator?: () => string;
}

interface ExtractedErrorInfo {
  readonly reasons: readonly string[];
  readonly apiMessage: string;
}

function defaultFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  return globalThis.fetch(input, init);
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timerId);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    const timerId = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function defaultBoundaryGenerator(): string {
  return `ex-libris-${globalThis.crypto.randomUUID()}`;
}

function cancelResponseBody(response: Response): void {
  if (response.body !== null) {
    void response.body.cancel().catch(() => undefined);
  }
}

function concatByteChunks(
  chunks: readonly Uint8Array[],
  totalBytes: number,
): Uint8Array {
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function mapGoogleAuthErrorToCloudBackupError(
  error: unknown,
): CloudBackupError {
  if (error instanceof GoogleAuthError) {
    if (error.code === "AUTH_CANCELLED") {
      return new CloudBackupError(
        "AUTH_CANCELLED",
        getCloudBackupErrorMessage("AUTH_CANCELLED"),
        { cause: error },
      );
    }
    if (error.code === "AUTH_NETWORK_ERROR") {
      return new CloudBackupError(
        "NETWORK_ERROR",
        getCloudBackupErrorMessage("NETWORK_ERROR"),
        { cause: error },
      );
    }
  }
  return new CloudBackupError(
    "UNAUTHORIZED",
    getCloudBackupErrorMessage("UNAUTHORIZED"),
    { cause: error },
  );
}

function rethrowOrWrapDownloadError(
  error: unknown,
  logger: DiagnosticLogger,
  message: string,
  signal?: AbortSignal,
): never {
  throwIfAborted(signal);
  if (isAbortError(error)) {
    throw error;
  }
  logger.error("backup", message, "errorCode=NETWORK_ERROR");
  throw new CloudBackupError(
    "NETWORK_ERROR",
    getCloudBackupErrorMessage("NETWORK_ERROR"),
    { cause: error },
  );
}

function parseNonNegativeSafeIntString(value: unknown): number | null {
  if (typeof value !== "string" || !NON_NEGATIVE_INT_PATTERN.test(value)) {
    return null;
  }
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : null;
}

function parseDriveBackupMetadata(entry: unknown): CloudBackupMetadata | null {
  if (!isRecord(entry) || !isRecord(entry.appProperties)) {
    return null;
  }
  const props = entry.appProperties;
  if (props.exLibrisType !== BACKUP_APP_PROPERTY_TYPE) {
    return null;
  }

  const fileId = entry.id;
  const name = entry.name;
  const byteSize = parseNonNegativeSafeIntString(entry.size);
  const schemaVersion = parseNonNegativeSafeIntString(props.schemaVersion);
  const kind = props.kind;
  const appVersion = props.appVersion;
  const createdAt = parseNonNegativeSafeIntString(props.createdAt);
  const contentHash = props.contentHash;
  const roots = parseNonNegativeSafeIntString(props.rootCount);
  const series = parseNonNegativeSafeIntString(props.seriesCount);
  const volumes = parseNonNegativeSafeIntString(props.volumeCount);
  const progress = parseNonNegativeSafeIntString(props.progressCount);
  const collections = parseNonNegativeSafeIntString(props.collectionCount);
  const seriesCollections = parseNonNegativeSafeIntString(
    props.seriesCollectionCount,
  );
  const bookmarks = parseNonNegativeSafeIntString(props.bookmarkCount);

  if (
    typeof fileId !== "string" ||
    fileId.trim().length === 0 ||
    typeof name !== "string" ||
    name.trim().length === 0 ||
    byteSize === null ||
    schemaVersion === null ||
    schemaVersion < 1 ||
    (kind !== "auto" && kind !== "manual") ||
    typeof appVersion !== "string" ||
    appVersion.trim().length === 0 ||
    createdAt === null ||
    typeof contentHash !== "string" ||
    !CONTENT_HASH_PATTERN.test(contentHash) ||
    roots === null ||
    series === null ||
    volumes === null ||
    progress === null ||
    collections === null ||
    seriesCollections === null ||
    bookmarks === null
  ) {
    return null;
  }

  const counts: CloudBackupCounts = {
    roots,
    series,
    volumes,
    progress,
    collections,
    seriesCollections,
    bookmarks,
  };

  return {
    fileId,
    name,
    kind: kind as CloudBackupKind,
    schemaVersion,
    appVersion,
    createdAt,
    byteSize,
    contentHash,
    counts,
  };
}

function compareBackupMetadataDesc(
  a: CloudBackupMetadata,
  b: CloudBackupMetadata,
): number {
  if (a.createdAt !== b.createdAt) {
    return b.createdAt - a.createdAt;
  }
  return a.fileId > b.fileId ? -1 : a.fileId < b.fileId ? 1 : 0;
}

function buildMultipartRelatedBody(
  input: UploadBackupInput,
  boundary: string,
): Uint8Array<ArrayBuffer> {
  const metadataJson = JSON.stringify({
    name: input.fileName,
    parents: ["appDataFolder"],
    mimeType: BACKUP_MIME_TYPE,
    appProperties: {
      exLibrisType: BACKUP_APP_PROPERTY_TYPE,
      schemaVersion: String(input.schemaVersion),
      kind: input.kind,
      createdAt: String(input.createdAt),
      appVersion: input.appVersion,
      contentHash: input.contentHash,
      rootCount: String(input.counts.roots),
      seriesCount: String(input.counts.series),
      volumeCount: String(input.counts.volumes),
      progressCount: String(input.counts.progress),
      collectionCount: String(input.counts.collections),
      seriesCollectionCount: String(input.counts.seriesCollections),
      bookmarkCount: String(input.counts.bookmarks),
    },
  });

  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadataJson}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${BACKUP_MIME_TYPE}\r\n\r\n`,
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--\r\n`);

  const body = new Uint8Array(
    preamble.byteLength + input.gzipBytes.byteLength + epilogue.byteLength,
  );
  body.set(preamble, 0);
  body.set(input.gzipBytes, preamble.byteLength);
  body.set(epilogue, preamble.byteLength + input.gzipBytes.byteLength);
  return body;
}

async function extractErrorInfo(
  response: Response,
  signal?: AbortSignal,
): Promise<ExtractedErrorInfo> {
  const reasons: string[] = [];
  let apiMessage = "";
  try {
    const payload = (await response.json()) as unknown;
    if (isRecord(payload) && isRecord(payload.error)) {
      if (typeof payload.error.message === "string") {
        apiMessage = payload.error.message;
      }
      if (Array.isArray(payload.error.errors)) {
        for (const item of payload.error.errors) {
          if (isRecord(item) && typeof item.reason === "string") {
            reasons.push(item.reason);
          }
        }
      }
    }
  } catch (error) {
    throwIfAborted(signal);
    if (isAbortError(error)) {
      throw error;
    }
  }
  return { reasons, apiMessage };
}

function classifyHttpError(
  status: number,
  info: ExtractedErrorInfo,
): { readonly error: CloudBackupError; readonly retriable: boolean } {
  if (status === 401) {
    return {
      error: new CloudBackupError(
        "UNAUTHORIZED",
        getCloudBackupErrorMessage("UNAUTHORIZED"),
        { status },
      ),
      retriable: false,
    };
  }
  if (status === 429) {
    return {
      error: new CloudBackupError(
        "RATE_LIMITED",
        getCloudBackupErrorMessage("RATE_LIMITED"),
        { status },
      ),
      retriable: true,
    };
  }
  if (status === 403) {
    if (
      info.reasons.includes("insufficientPermissions") ||
      info.apiMessage
        .toLowerCase()
        .includes("insufficient authentication scopes")
    ) {
      return {
        error: new CloudBackupError(
          "SCOPE_REQUIRED",
          getCloudBackupErrorMessage("SCOPE_REQUIRED"),
          { status },
        ),
        retriable: false,
      };
    }
    if (info.reasons.some((reason) => RATE_LIMIT_REASONS.has(reason))) {
      return {
        error: new CloudBackupError(
          "RATE_LIMITED",
          getCloudBackupErrorMessage("RATE_LIMITED"),
          { status },
        ),
        retriable: true,
      };
    }
    return {
      error: new CloudBackupError(
        "FORBIDDEN",
        getCloudBackupErrorMessage("FORBIDDEN"),
        { status },
      ),
      retriable: false,
    };
  }
  if (status === 404) {
    return {
      error: new CloudBackupError(
        "NOT_FOUND",
        getCloudBackupErrorMessage("NOT_FOUND"),
        { status },
      ),
      retriable: false,
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      error: new CloudBackupError(
        "NETWORK_ERROR",
        getCloudBackupErrorMessage("NETWORK_ERROR"),
        { status },
      ),
      retriable: true,
    };
  }
  return {
    error: new CloudBackupError(
      "NETWORK_ERROR",
      getCloudBackupErrorMessage("NETWORK_ERROR"),
      { status },
    ),
    retriable: false,
  };
}

export class GoogleDriveAppDataClient implements DriveAppDataClient {
  private readonly authBridge: GoogleAuthBridge;
  private readonly fetchFn: typeof fetch;
  private readonly logger: DiagnosticLogger;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxListPages: number;
  private readonly sleepFn: SleepFn;
  private readonly boundaryGenerator: () => string;

  constructor(options: GoogleDriveAppDataClientOptions) {
    this.authBridge = options.authBridge;
    this.fetchFn = options.fetchFn ?? defaultFetch;
    this.logger = options.logger ?? diagnosticLogger;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxListPages = options.maxListPages ?? DEFAULT_MAX_LIST_PAGES;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.boundaryGenerator =
      options.boundaryGenerator ?? defaultBoundaryGenerator;
  }

  private async ensureSessionWithScope(): Promise<void> {
    const cached = this.authBridge.getCachedSession();
    let session: GoogleAuthSession | null;
    if (cached !== null) {
      session = cached;
    } else {
      try {
        session = await this.authBridge.getSession();
      } catch (error) {
        throw mapGoogleAuthErrorToCloudBackupError(error);
      }
    }
    if (session === null) {
      throw new CloudBackupError(
        "UNAUTHORIZED",
        getCloudBackupErrorMessage("UNAUTHORIZED"),
      );
    }
    if (!session.hasAppDataScope) {
      throw new CloudBackupError(
        "SCOPE_REQUIRED",
        getCloudBackupErrorMessage("SCOPE_REQUIRED"),
      );
    }
  }

  private async acquireAccessToken(
    options?: GetAccessTokenOptions,
  ): Promise<string> {
    try {
      return options !== undefined
        ? await this.authBridge.getValidAccessToken(options)
        : await this.authBridge.getValidAccessToken();
    } catch (error) {
      throw mapGoogleAuthErrorToCloudBackupError(error);
    }
  }

  private async executeFetch(
    url: string,
    init: RequestInit,
    token: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    throwIfAborted(signal);
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${token}`,
    };
    try {
      return await this.fetchFn(url, { ...init, headers, signal });
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      this.logger.error(
        "backup",
        "Drive appDataFolder request failed",
        "errorCode=NETWORK_ERROR",
      );
      throw new CloudBackupError(
        "NETWORK_ERROR",
        getCloudBackupErrorMessage("NETWORK_ERROR"),
        { cause: error },
      );
    }
  }

  private async requestWithAuthAndRetry(
    url: string,
    init: RequestInit,
    signal?: AbortSignal,
    allowNotFound = false,
  ): Promise<Response> {
    let attempt = 0;
    while (true) {
      throwIfAborted(signal);
      await this.ensureSessionWithScope();
      let token = await this.acquireAccessToken();
      await this.ensureSessionWithScope();
      let response = await this.executeFetch(url, init, token, signal);

      if (response.status === 401) {
        cancelResponseBody(response);
        token = await this.acquireAccessToken({
          forceRefresh: true,
          failedToken: token,
        });
        await this.ensureSessionWithScope();
        response = await this.executeFetch(url, init, token, signal);
      }

      if (response.ok || (allowNotFound && response.status === 404)) {
        return response;
      }

      const info = await extractErrorInfo(response, signal);
      const { error, retriable } = classifyHttpError(response.status, info);
      this.logger.error(
        "backup",
        "Drive appDataFolder API error",
        `status=${response.status} errorCode=${error.code} attempt=${attempt}`,
      );

      if (retriable && attempt < this.maxRetries) {
        const delayMs = this.baseBackoffMs * 2 ** attempt;
        await this.sleepFn(delayMs, signal);
        throwIfAborted(signal);
        attempt += 1;
        continue;
      }

      throw error;
    }
  }

  private async parseJsonResponse(
    response: Response,
    signal?: AbortSignal,
  ): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      throwIfAborted(signal);
      if (isAbortError(error)) {
        throw error;
      }
      this.logger.error(
        "backup",
        "Drive appDataFolder JSON parse failed",
        "errorCode=NETWORK_ERROR",
      );
      throw new CloudBackupError(
        "NETWORK_ERROR",
        getCloudBackupErrorMessage("NETWORK_ERROR"),
        { cause: error },
      );
    }
  }

  async listBackups(
    signal?: AbortSignal,
  ): Promise<readonly CloudBackupMetadata[]> {
    const results: CloudBackupMetadata[] = [];
    let pageToken: string | null = null;

    for (let page = 0; page < this.maxListPages; page += 1) {
      const url =
        pageToken !== null
          ? `${DRIVE_FILES_LIST_URL}&pageToken=${encodeURIComponent(pageToken)}`
          : DRIVE_FILES_LIST_URL;
      const response = await this.requestWithAuthAndRetry(
        url,
        { method: "GET", headers: { Accept: "application/json" } },
        signal,
      );
      const payload = await this.parseJsonResponse(response, signal);
      if (!isRecord(payload)) {
        throw new CloudBackupError(
          "NETWORK_ERROR",
          getCloudBackupErrorMessage("NETWORK_ERROR"),
        );
      }

      const files = Array.isArray(payload.files) ? payload.files : [];
      for (const entry of files) {
        if (
          !isRecord(entry) ||
          !isRecord(entry.appProperties) ||
          entry.appProperties.exLibrisType !== BACKUP_APP_PROPERTY_TYPE
        ) {
          continue;
        }
        const parsed = parseDriveBackupMetadata(entry);
        if (parsed === null) {
          this.logger.warn(
            "backup",
            "Skipped corrupt backup metadata",
            "reason=invalid-app-properties",
          );
          continue;
        }
        results.push(parsed);
      }

      const nextToken = payload.nextPageToken;
      if (typeof nextToken === "string" && nextToken.length > 0) {
        pageToken = nextToken;
      } else {
        break;
      }
    }

    return results.sort(compareBackupMetadataDesc);
  }

  async uploadBackup(
    input: UploadBackupInput,
    signal?: AbortSignal,
  ): Promise<CloudBackupMetadata> {
    if (input.gzipBytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }

    const boundary = this.boundaryGenerator();
    const body = buildMultipartRelatedBody(input, boundary);
    const response = await this.requestWithAuthAndRetry(
      DRIVE_FILES_UPLOAD_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": `multipart/related; boundary=${boundary}`,
          Accept: "application/json",
        },
        body,
      },
      signal,
    );
    const payload = await this.parseJsonResponse(response, signal);
    const metadata = parseDriveBackupMetadata(payload);
    if (metadata === null) {
      this.logger.error(
        "backup",
        "Drive appDataFolder upload response invalid",
        "errorCode=NETWORK_ERROR",
      );
      throw new CloudBackupError(
        "NETWORK_ERROR",
        getCloudBackupErrorMessage("NETWORK_ERROR"),
      );
    }
    return metadata;
  }

  async downloadBackup(
    fileId: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const url = `${DRIVE_FILES_BASE_URL}/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.requestWithAuthAndRetry(
      url,
      { method: "GET" },
      signal,
      false,
    );

    const contentLengthRaw = response.headers.get("content-length");
    if (contentLengthRaw !== null) {
      const trimmedLength = contentLengthRaw.trim();
      if (NON_NEGATIVE_INT_PATTERN.test(trimmedLength)) {
        const parsedLength = parseNonNegativeSafeIntString(trimmedLength);
        if (
          parsedLength === null ||
          parsedLength > BACKUP_MAX_COMPRESSED_BYTES
        ) {
          cancelResponseBody(response);
          throw new CloudBackupError(
            "PAYLOAD_INVALID",
            getCloudBackupErrorMessage("PAYLOAD_INVALID"),
          );
        }
      }
    }

    if (response.body === null) {
      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (error) {
        rethrowOrWrapDownloadError(
          error,
          this.logger,
          "Drive appDataFolder download failed",
          signal,
        );
      }
      if (buffer.byteLength > BACKUP_MAX_COMPRESSED_BYTES) {
        throw new CloudBackupError(
          "PAYLOAD_INVALID",
          getCloudBackupErrorMessage("PAYLOAD_INVALID"),
        );
      }
      return new Uint8Array(buffer);
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        throwIfAborted(signal);
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        totalBytes += value.byteLength;
        if (totalBytes > BACKUP_MAX_COMPRESSED_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new CloudBackupError(
            "PAYLOAD_INVALID",
            getCloudBackupErrorMessage("PAYLOAD_INVALID"),
          );
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof CloudBackupError) {
        throw error;
      }
      await reader.cancel().catch(() => undefined);
      rethrowOrWrapDownloadError(
        error,
        this.logger,
        "Drive appDataFolder download stream failed",
        signal,
      );
    }

    return concatByteChunks(chunks, totalBytes);
  }

  async deleteBackup(fileId: string, signal?: AbortSignal): Promise<void> {
    const url = `${DRIVE_FILES_BASE_URL}/${encodeURIComponent(fileId)}`;
    const response = await this.requestWithAuthAndRetry(
      url,
      { method: "DELETE" },
      signal,
      true,
    );
    cancelResponseBody(response);
  }
}
