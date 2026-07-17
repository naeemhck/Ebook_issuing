import { loadConfig } from "../server/config.js";
import { KohaClient } from "../server/koha/KohaClient.js";
import { KohaFileService } from "../server/koha/KohaFileService.js";

async function bytes(body: ReadableStream<Uint8Array> | null) {
  if (!body) return 0;
  let total = 0;
  for await (const chunk of KohaFileService.nodeStream(body)) total += chunk.length;
  return total;
}

const config = { ...loadConfig(), pdfStorageMode: "koha" as const };
const service = new KohaFileService(config, new KohaClient(config));
const metadata = await service.getMetadata(1);
console.log({ metadata: { biblioId: metadata.biblioId, uploadId: metadata.uploadId, category: metadata.category, public: metadata.public, permanent: metadata.permanent, active: metadata.active, mimeType: metadata.mimeType, fileSizeBytes: metadata.fileSizeBytes } });
for (const request of [
  { name: "GET", method: "GET" as const },
  { name: "HEAD", method: "HEAD" as const },
  { name: "RANGE", method: "GET" as const, range: "bytes=0-1023" },
  { name: "INVALID_RANGE", method: "GET" as const, range: "bytes=999999999-" }
]) {
  const response = await service.getContent({ biblioId: 1, method: request.method, range: request.range });
  console.log({ name: request.name, status: response.status, bytes: await bytes(response.body), contentType: response.headers.get("content-type"), contentLength: response.headers.get("content-length"), contentRange: response.headers.get("content-range"), acceptRanges: response.headers.get("accept-ranges") });
}
