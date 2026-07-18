import { Readable } from "node:stream";
import type { AppConfig } from "../config.js";
import { KohaError } from "./kohaErrors.js";
import type { KohaEbookMetadata } from "./kohaTypes.js";
import { KohaClient } from "./KohaClient.js";

export type KohaContentResult = {
  status: 200 | 206 | 416;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
};

export class KohaFileService {
  constructor(private config: AppConfig, private client: KohaClient) {}

  private path(template: string, biblioId: number) {
    return template.replace("{biblioId}", encodeURIComponent(String(biblioId)));
  }

  private validateBiblioId(value: number) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new KohaError("KOHA_METADATA_INVALID", "The Koha biblio ID is invalid.", 400);
  }

  private async request(path: string, init: RequestInit, retry = true): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.config.kohaApiUrl}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${await this.client.getServiceAccessToken()}` },
        signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs)
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") throw new KohaError("KOHA_TIMEOUT", "Koha timed out.", 504);
      throw new KohaError("KOHA_UNAVAILABLE", "Koha is unavailable.", 503);
    }
    if (response.status === 401 && retry) {
      this.client.clearServiceAccessToken();
      return this.request(path, init, false);
    }
    return response;
  }

  async getMetadata(biblioId: number): Promise<KohaEbookMetadata> {
    this.validateBiblioId(biblioId);
    if (this.config.useSimulatedKoha) {const titles:Record<number,string>={101:"Progress Book",102:"Unread Book",103:"Expired Book",104:"Returned Book",105:"Other Patron Book"};return { biblioId, title: titles[biblioId]??`Koha Bibliographic Record #${biblioId}`, uploadId: biblioId, originalFilename: "simulated.pdf", mimeType: "application/pdf", fileSizeBytes: 1024, sha256: "0".repeat(64), category: this.config.kohaAllowedUploadCategory, public: false, permanent: true, active: true };}
    const response = await this.request(this.path(this.config.kohaEbookMetadataPath, biblioId), { headers: { Accept: "application/json" } });
    if (response.status === 404) throw new KohaError("KOHA_ENDPOINT_NOT_FOUND", "eBook content is unavailable.", 404);
    if (response.status === 409) throw new KohaError("KOHA_MAPPING_UNAVAILABLE", "The eBook mapping is unavailable.", 409);
    if (response.status === 401 || response.status === 403) throw new KohaError("KOHA_PERMISSION_DENIED", "The Koha content service account is not authorized.", response.status);
    if (!response.ok) throw new KohaError("KOHA_UNAVAILABLE", "Koha metadata is unavailable.", response.status);
    let raw: any;
    try { raw = await response.json(); } catch { throw new KohaError("KOHA_METADATA_INVALID", "Koha returned invalid eBook metadata.", 502); }
    const file = raw?.file;
    const metadata: KohaEbookMetadata = {
      biblioId: Number(raw?.biblio_id), title: String(raw?.title ?? "").trim(), uploadId: Number(file?.upload_id),
      originalFilename: String(file?.original_filename ?? "").trim(), mimeType: file?.mime_type,
      fileSizeBytes: Number(file?.file_size_bytes), sha256: file?.sha256 == null ? null : String(file.sha256),
      category: String(file?.category ?? ""), public: file?.public, permanent: file?.permanent, active: file?.active
    };
    if (metadata.biblioId !== biblioId || !metadata.title || !Number.isSafeInteger(metadata.uploadId) || metadata.uploadId <= 0 || !metadata.originalFilename || metadata.mimeType !== "application/pdf" || !Number.isSafeInteger(metadata.fileSizeBytes) || metadata.fileSizeBytes <= 0 || metadata.category !== this.config.kohaAllowedUploadCategory || metadata.public !== false || metadata.permanent !== true || metadata.active !== true || (metadata.sha256 !== null && !/^[a-f0-9]{64}$/i.test(metadata.sha256))) {
      throw new KohaError("KOHA_METADATA_INVALID", "Koha returned eBook metadata that violates the portal content policy.", 502);
    }
    return metadata;
  }

  async getContent(input: { biblioId: number; method: "GET" | "HEAD"; range?: string }): Promise<KohaContentResult> {
    this.validateBiblioId(input.biblioId);
    const headers: Record<string, string> = { Accept: "application/pdf" };
    if (input.range) headers.Range = input.range;
    const response = await this.request(this.path(this.config.kohaEbookContentPath, input.biblioId), { method: input.method, headers });
    if (![200, 206, 416].includes(response.status)) {
      if (response.status === 404) throw new KohaError("KOHA_ENDPOINT_NOT_FOUND", "eBook content is unavailable.", 404);
      if (response.status === 409) throw new KohaError("KOHA_MAPPING_UNAVAILABLE", "The eBook mapping is unavailable.", 409);
      if (response.status === 415) throw new KohaError("KOHA_CONTENT_INVALID", "The mapped eBook content is invalid.", 415);
      if (response.status === 401 || response.status === 403) throw new KohaError("KOHA_PERMISSION_DENIED", "The Koha content service account is not authorized.", response.status);
      throw new KohaError("KOHA_UNAVAILABLE", "Koha content is unavailable.", response.status);
    }
    return { status: response.status as 200 | 206 | 416, headers: response.headers, body: input.method === "HEAD" ? null : response.body };
  }

  async healthCheck() { await this.getMetadata(1); return true; }

  static nodeStream(body: ReadableStream<Uint8Array>) { return Readable.fromWeb(body as any); }
}
