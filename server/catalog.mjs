import {getMethodCategories} from '../method-categories.js';
import {normalizeAffiliations} from '../paper-affiliations.js';
export const CATALOG_LIMITS = Object.freeze({ requestBytes: 40 * 1024 * 1024, snapshotBytes: 8 * 1024 * 1024, pdfBytes: 25 * 1024 * 1024, imageBytes: 3 * 1024 * 1024, totalImageBytes: 5 * 1024 * 1024, figures: 40, methods: 40, pages: 100, imageSide: 12e3, imagePixels: 24e6 });
const RECORD_PREFIX = "catalog/v1/records/", BLOB_PREFIX = "catalog/v1/blobs/", MAX_RECORD_BYTES = 1024 * 1024;
const ID = /^[a-z0-9][a-z0-9_-]{0,95}$/i, SHA = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
const SOURCE_HOSTS = /* @__PURE__ */ new Set(["doi.org", "dx.doi.org", "nature.com", "www.nature.com", "pubs.acs.org", "onlinelibrary.wiley.com", "pubs.rsc.org", "science.org", "www.science.org", "sciencedirect.com", "www.sciencedirect.com", "link.springer.com", "arxiv.org", "chemrxiv.org"]);
class CatalogError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function invalid(message = "公开文献的数据格式无效。") {
  throw new CatalogError(400, "CATALOG_INVALID", message);
}
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data).replace(/[<>&]/g, (char) => ({ "<": "\\u003c", ">": "\\u003e", "&": "\\u0026" })[char]), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra } });
}
function failure(error, head = false) {
  const safe = error instanceof CatalogError ? error : new CatalogError(503, "CATALOG_UNAVAILABLE", "公开文献服务暂时不可用，请稍后重试。");
  const response = json({ error: { code: safe.code, message: safe.message } }, safe.status);
  return head ? new Response(null, { status: response.status, headers: response.headers }) : response;
}
function object(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function validId(value) {
  return typeof value === "string" && ID.test(value) && !["constructor", "prototype", "__proto__"].includes(value.toLowerCase());
}
function validRowId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_:-]{0,159}$/i.test(value) && !["constructor", "prototype", "__proto__"].includes(value.toLowerCase());
}
function identity(request) {
  const id = request.headers.get("oai-authenticated-user-id");
  return typeof id === "string" && !!id.trim() && id.length <= 512 && !/[\u0000-\u001f\u007f]/u.test(id);
}
export function isCatalogOwner(request, env = {}) {
  const email = request.headers.get("oai-authenticated-user-email"), owner = env.CHEMLENS_OWNER_EMAIL;
  return identity(request) && typeof email === "string" && !!email.trim() && typeof owner === "string" && !!owner.trim() && email.trim().toLowerCase() === owner.trim().toLowerCase();
}
export function isCatalogAdmin(request, env = {}) {
  return isCatalogOwner(request,env) || env.CHEMLENS_LOCAL_CATALOG_ADMIN === true && identity(request);
}
function admin(request, env) {
  if (!identity(request)) throw new CatalogError(401, "AUTH_REQUIRED", "请先登录后管理公开文献。");
  if (!isCatalogAdmin(request, env)) throw new CatalogError(403, "CATALOG_ADMIN_REQUIRED", "只有网站管理员可以发布或撤回公开文献。");
  if (request.headers.get("Origin") !== new URL(request.url).origin) throw new CatalogError(403, "ORIGIN_REJECTED", "公开文献的更改必须来自当前网站。");
}
function storage(env, write = false) {
  const bucket = env.BUCKET;
  if (!bucket || typeof bucket.get !== "function" || write && typeof bucket.put !== "function") throw new CatalogError(503, "CATALOG_STORAGE_NOT_CONFIGURED", "公开文献存储尚未配置。");
  return bucket;
}
function text(value, max = 2e3, required = false) {
  if (value === void 0 || value === null) value = "";
  if (typeof value !== "string") invalid();
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "").trim();
  if (clean.length > max || required && !clean) invalid("公开文献的文字字段为空或超过长度限制。");
  if (/<\/?[a-z][a-z0-9-]*(?:\s|\/?>)/i.test(clean)) invalid("公开文献只接受纯文字，请移除 HTML 标签或脚本。");
  return clean;
}
function texts(value, maxItems = 32, maxLength = 120) {
  if (value === void 0 || value === null) return [];
  if (!Array.isArray(value) || value.length > maxItems) invalid();
  return [...new Set(value.map((item) => text(item, maxLength)).filter(Boolean))];
}
function page(value, pages, nullable = false) {
  if (nullable && (value === null || value === void 0 || value === "")) return null;
  if (!Number.isInteger(value) || value < 1 || value > pages) invalid("图表和计算步骤的证据页码须位于该 PDF 的有效页码范围内。");
  return value;
}
function sourceUrl(value, doi) {
  const raw = text(value, 1200);
  if (!raw) return doi ? "https://doi.org/" + doi : "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    invalid("文献来源链接无效。");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !SOURCE_HOSTS.has(url.hostname.toLowerCase())) invalid("文献来源链接仅支持 HTTPS DOI 或受支持的出版社来源，不能使用任意外部地址。");
  return url.href;
}
function review(value, pages) {
  if (value === void 0 || value === null) return void 0;
  if (!object(value) || value.evidencePages !== void 0 && (!Array.isArray(value.evidencePages) || value.evidencePages.length > 100)) invalid();
  return { strengthTypes: texts(value.strengthTypes, 8, 80), highlight: text(value.highlight, 1500), reasoning: text(value.reasoning, 6e3), evidencePages: [...new Set((value.evidencePages === void 0 ? [] : value.evidencePages).map((n) => page(n, pages)))], caveat: text(value.caveat, 3e3), scientificQuestion: text(value.scientificQuestion, 3e3), assessmentSource: text(value.assessmentSource, 500) };
}
function palette(value, pages) {
  if (value === void 0 || value === null) return void 0;
  if (!object(value) || !Array.isArray(value.colors) || value.colors.length > 5) invalid("公开色卡最多包含五种有效 HEX 颜色。");
  const colors = value.colors.map((item) => {
    if (!object(item) || typeof item.hex !== "string" || !/^#[a-f0-9]{6}$/i.test(item.hex)) invalid("色卡必须使用六位 HEX 颜色。");
    const color = { hex: item.hex.toUpperCase() };
    if (item.share !== void 0) {
      if (!Number.isFinite(item.share) || item.share < 0 || item.share > 1) invalid();
      color.share = item.share;
    }
    if (item.name !== void 0) color.name = text(item.name, 100);
    return color;
  });
  if (value.sourcePages !== void 0 && (!Array.isArray(value.sourcePages) || value.sourcePages.length > 100)) invalid();
  return { colors, sourcePages: [...new Set((value.sourcePages || []).map((n) => page(n, pages)))], sourceFigures: texts(value.sourceFigures, 80, 100), annotation: text(value.annotation, 1500), algorithm: text(value.algorithm, 100) };
}
function summary(value) {
  if (value === void 0 || value === null) return void 0;
  if (typeof value === "string") return text(value, 12e3);
  if (!object(value)) invalid();
  return { researchQuestion: text(value.researchQuestion, 5e3), mainFindings: texts(value.mainFindings, 30, 3e3), novelty: text(value.novelty, 5e3), limitations: texts(value.limitations, 30, 2e3) };
}
function paperInfo(value) {
  if (!object(value) || !validId(value.id)) invalid("文献标识无效。");
  const pages = page(value.pages, CATALOG_LIMITS.pages), doi = text(value.doi, 240);
  if (doi && !/^10\.\d{4,9}\/[^\s<>#?"\\]+$/i.test(doi)) invalid("DOI 格式无效。");
  const result = { id: value.id, title: text(value.title, 400, true), englishTitle: text(value.englishTitle, 1e3), authors: texts(value.authors, 50, 200), journal: text(value.journal, 300), year: text(value.year === void 0 ? "" : String(value.year), 20), volume: text(value.volume, 100), issue: text(value.issue, 100), sourcePages: text(value.sourcePages, 200), doi, url: sourceUrl(value.url, doi), pages, tags: texts(value.tags), researchFields: texts(value.researchFields, 12, 120), scientificAnswer: text(value.scientificAnswer, 8e3) };
  if(value.shortTitle!==undefined)result.shortTitle=text(value.shortTitle,100);
  for (const key of ["chineseTitle", "articleNumber", "citation", "short"]) if (value[key] !== void 0) result[key] = text(value[key], key === "citation" ? 3e3 : 500);
  const s = summary(value.summary);
  if (s !== void 0) result.summary = s;
  const insight = review(value.insight, pages);
  if (insight) result.insight = insight;
  const colors = palette(value.palette, pages);
  const affiliations=normalizeAffiliations(value.affiliations,pages);
  if(affiliations.length)result.affiliations=affiliations;
  if (colors) result.palette = colors;
  if (object(value.analysis) && value.analysis.summary !== void 0) result.analysis = { summary: summary(value.analysis.summary) };
  return result;
}
function figureInfo(value, paperId, pages) {
  if (!object(value) || !validRowId(value.id)) invalid("图表标识无效。");
  const result = { id: value.id, paperId, title: text(value.title, 400, true), number: text(value.number, 80, true), page: page(value.page, pages), tags: texts(value.tags), category: text(value.category, 120), method: text(value.method, 300), description: text(value.description, 2e3), question: text(value.question, 8e3), reading: text(value.reading, 1e4), finding: text(value.finding, 1e4), limits: text(value.limits, 8e3), caption: text(value.caption, 2e4), captionOriginal: text(value.captionOriginal, 2e4), captionZh: text(value.captionZh, 2e4), captionEdited: value.captionEdited === true, tagsEdited: value.tagsEdited === true };
  return result;
}
function methodInfo(value, paperId, pages) {
  if (!object(value) || !validRowId(value.id)) invalid("计算方法标识无效。");
  return { id: value.id, paperId, categories:getMethodCategories(value),categoriesEdited:value.categoriesEdited===true,title: text(value.title, 400, true), software: text(value.software, 300), page: page(value.page, pages, true), parameters: text(value.parameters, 2e4), evidence: text(value.evidence, 1e4) };
}
function dimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > CATALOG_LIMITS.imageSide || height > CATALOG_LIMITS.imageSide || width * height > CATALOG_LIMITS.imagePixels) invalid("图像尺寸无效；每边最多 12000 像素且总像素不能超过 2400 万。");
  return { width, height };
}
function imageInfo(bytes, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), ascii = (start, length) => String.fromCharCode(...bytes.subarray(start, start + length));
  let found;
  if (type === "image/png") {
    if (bytes.length < 45 || ascii(0, 8) !== "PNG\r\n\n") invalid("PNG 图像内容无效。");
    let at = 8, first = true, idat = false, ended = false;
    while (at + 12 <= bytes.length) {
      const length = view.getUint32(at), kind = ascii(at + 4, 4);
      if (length > bytes.length - at - 12) invalid("PNG 图像不完整。");
      if (first) {
        if (kind !== "IHDR" || length !== 13) invalid("PNG 图像头无效。");
        found = dimensions(view.getUint32(at + 8), view.getUint32(at + 12));
        first = false;
      }
      if (kind === "IDAT") idat = true;
      at += length + 12;
      if (kind === "IEND") {
        if (length !== 0 || at !== bytes.length) invalid("PNG 图像结束标记无效。");
        ended = true;
        break;
      }
    }
    if (!found || !idat || !ended) invalid("PNG 图像不完整。");
  } else if (type === "image/jpeg") {
    if (bytes.length < 12 || view.getUint16(0) !== 65496 || view.getUint16(bytes.length - 2) !== 65497) invalid("JPEG 图像内容无效。");
    let at = 2, scan = false;
    while (at < bytes.length - 2) {
      if (bytes[at++] !== 255) invalid("JPEG 图像标记无效。");
      while (bytes[at] === 255) at++;
      const marker = bytes[at++];
      if (at + 2 > bytes.length) invalid();
      const length = view.getUint16(at);
      if (length < 2 || at + length > bytes.length - 2) invalid("JPEG 图像不完整。");
      if ([192, 193, 194].includes(marker)) {
        if (length < 8) invalid();
        found = dimensions(view.getUint16(at + 5), view.getUint16(at + 3));
      }
      if (marker === 218) {
        scan = true;
        break;
      }
      at += length;
    }
    if (!found || !scan) invalid("JPEG 图像缺少尺寸或扫描数据。");
  } else {
    if (bytes.length < 20 || ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WEBP" || view.getUint32(4, true) + 8 !== bytes.length) invalid("WebP 图像内容无效。");
    let at = 12, encoded = false, canvas;
    while (at + 8 <= bytes.length) {
      const kind = ascii(at, 4), length = view.getUint32(at + 4, true), start = at + 8;
      if (length > bytes.length - start) invalid("WebP 图像不完整。");
      if (kind === "ANIM" || kind === "ANMF") invalid("公开图表暂不接受动画图像。");
      if (kind === "VP8X") {
        if (length !== 10 || bytes[start] & 2) invalid("WebP 扩展图像头无效。");
        canvas = dimensions(1 + bytes[start + 4] + (bytes[start + 5] << 8) + (bytes[start + 6] << 16), 1 + bytes[start + 7] + (bytes[start + 8] << 8) + (bytes[start + 9] << 16));
      }
      if (kind === "VP8 ") {
        if (length < 10 || ascii(start + 3, 3) !== "*") invalid("WebP 图像帧无效。");
        found = dimensions(view.getUint16(start + 6, true) & 16383, view.getUint16(start + 8, true) & 16383);
        encoded = true;
      }
      if (kind === "VP8L") {
        if (length < 5 || bytes[start] !== 47) invalid("WebP 无损图像头无效。");
        found = dimensions(1 + bytes[start + 1] + ((bytes[start + 2] & 63) << 8), 1 + (bytes[start + 2] >> 6) + (bytes[start + 3] << 2) + ((bytes[start + 4] & 15) << 10));
        encoded = true;
      }
      at = start + length + length % 2;
    }
    if (!encoded || !found || at !== bytes.length || canvas && (canvas.width !== found.width || canvas.height !== found.height)) invalid("WebP 图像尺寸或数据不一致。");
  }
  return found;
}
function decodeImage(value) {
  if (typeof value !== "string") invalid("公开图像必须是 PNG、JPEG 或 WebP data URL。");
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) invalid("公开图像必须是有效的 PNG、JPEG 或 WebP。");
  if (match[2].length > Math.ceil(CATALOG_LIMITS.imageBytes / 3) * 4) throw new CatalogError(413, "CATALOG_IMAGE_TOO_LARGE", "单张图像不能超过 3 MiB。");
  let binary2;
  try {
    binary2 = atob(match[2]);
  } catch {
    invalid("图像 base64 数据无效。");
  }
  if (binary2.length > CATALOG_LIMITS.imageBytes) throw new CatalogError(413, "CATALOG_IMAGE_TOO_LARGE", "单张图像不能超过 3 MiB。");
  const bytes = Uint8Array.from(binary2, (char) => char.charCodeAt(0));
  let size;
  try {
    size = imageInfo(bytes, match[1]);
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    invalid("图像内容或尺寸无效。");
  }
  return { bytes, contentType: match[1], ...size };
}
async function hash(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function boundedBody(request) {
  const declared = request.headers.get("Content-Length");
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)))) invalid("请求长度无效。");
  if (declared !== null && Number(declared) > CATALOG_LIMITS.requestBytes) throw new CatalogError(413, "CATALOG_TOO_LARGE", "公开文献表单不能超过 22 MiB。");
  const chunks = [], reader = request.body?.getReader();
  let total = 0;
  try {
    if (reader) for (; ; ) {
      const item = await reader.read();
      if (item.done) break;
      total += item.value.byteLength;
      if (total > CATALOG_LIMITS.requestBytes) {
        try {
          await reader.cancel();
        } catch {
        }
        throw new CatalogError(413, "CATALOG_TOO_LARGE", "公开文献表单不能超过 22 MiB。");
      }
      chunks.push(item.value);
    }
  } finally {
    reader?.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}
async function parsePublication(request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("multipart/form-data")) throw new CatalogError(415, "CATALOG_MULTIPART_REQUIRED", "请使用包含 snapshot 和 PDF file 的上传表单。");
  const bytes = await boundedBody(request);
  let form;
  try {
    form = await new Request(request.url, { method: "POST", headers: { "Content-Type": request.headers.get("Content-Type") }, body: bytes }).formData();
  } catch {
    invalid("公开文献表单无法读取。");
  }
  const raw = form.get("snapshot");
  if (typeof raw !== "string" || encoder.encode(raw).length > CATALOG_LIMITS.snapshotBytes) throw new CatalogError(413, "CATALOG_SNAPSHOT_TOO_LARGE", "文献快照须为不超过 8 MiB 的 JSON。");
  let snapshot;
  try {
    snapshot = JSON.parse(raw);
  } catch {
    invalid("文献快照不是有效 JSON。");
  }
  if (!object(snapshot)) invalid();
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function" || !file.size || file.size > CATALOG_LIMITS.pdfBytes) throw new CatalogError(413, "CATALOG_PDF_TOO_LARGE", "公开文献需要非空且不超过 25 MiB 的原 PDF。");
  if (file.type && !["application/pdf", "application/octet-stream"].includes(file.type)) throw new CatalogError(415, "CATALOG_PDF_REQUIRED", "公开文献必须提供 PDF。");
  const pdf = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder("latin1").decode(pdf.subarray(0, 1024)).includes("%PDF-")) invalid("上传内容不是 PDF。");
  return { snapshot, pdf };
}
const recordKey = (id) => RECORD_PREFIX + id + ".json", blobKey = (sha) => BLOB_PREFIX + sha;
function etag(object2) {
  if (typeof object2?.httpEtag === "string" && object2.httpEtag) return object2.httpEtag;
  if (typeof object2?.etag === "string" && object2.etag) return '"' + object2.etag.replaceAll('"', "") + '"';
  return null;
}
async function load(bucket, id) {
  const object2 = await bucket.get(recordKey(id));
  if (!object2) return { record: null, etag: null };
  if (Number.isFinite(object2.size) && object2.size > MAX_RECORD_BYTES) throw new CatalogError(503, "CATALOG_RECORD_INVALID", "公开文献记录暂时无法读取。");
  let record;
  try {
    const raw = await object2.text();
    if (encoder.encode(raw).length > MAX_RECORD_BYTES) throw new Error();
    record = JSON.parse(raw);
  } catch {
    throw new CatalogError(503, "CATALOG_RECORD_INVALID", "公开文献记录暂时无法读取。");
  }
  if (!objectRecord(record, id)) throw new CatalogError(503, "CATALOG_RECORD_INVALID", "公开文献记录暂时无法读取。");
  return { record, etag: etag(object2) };
}
function objectRecord(record, id) {
  return object(record) && record.schemaVersion === 1 && record.id === id && typeof record.published === "boolean" && SHA.test(record.revision) && typeof record.updatedAt === "string" && (!record.published || object(record.paper) && record.paper.id === id && Array.isArray(record.figures) && Array.isArray(record.methods) && object(record.images) && object(record.pdf) && SHA.test(record.pdf.sha256));
}
function entry(record) {
  const base = "/api/catalog/" + encodeURIComponent(record.id);
  return { id: record.id, revision: record.revision, updatedAt: record.updatedAt, paper: { ...record.paper, pdfUrl: base + "/pdf", filename: "paper-" + record.id + ".pdf", releaseAccess: { originalPdf: true, figureImages: true }, publicCatalog: true, catalogRevision: record.revision }, figures: record.figures.map((figure) => ({ ...figure, ...Object.hasOwn(record.images, figure.id) ? { image: base + "/figures/" + encodeURIComponent(figure.id) } : {} })), methods: record.methods };
}
function condition(current) {
  if (!current.record) return new Headers({ "If-None-Match": "*" });
  if (!current.etag) throw new CatalogError(503, "CATALOG_CONCURRENCY_UNAVAILABLE", "存储未提供安全更新条件，未更改公开文献。");
  return new Headers({ "If-Match": current.etag });
}
async function storeBlob(bucket, blob) {
  const key = blobKey(blob.sha256), existing = await bucket.get(key);
  if (existing) {
    if (Number.isFinite(existing.size) && existing.size !== blob.size) throw new CatalogError(503, "CATALOG_BLOB_INVALID", "公开文献文件校验失败。");
    return;
  }
  await bucket.put(key, blob.bytes, { onlyIf: new Headers({ "If-None-Match": "*" }), httpMetadata: { contentType: blob.contentType } });
}
async function publish(request, bucket) {
  const { snapshot, pdf } = await parsePublication(request), paper = paperInfo(snapshot.paper), id = paper.id;
  if (snapshot.figures !== void 0 && !Array.isArray(snapshot.figures) || snapshot.methods !== void 0 && !Array.isArray(snapshot.methods)) invalid();
  const rawFigures = snapshot.figures || [], rawMethods = snapshot.methods || [];
  if (rawFigures.length > CATALOG_LIMITS.figures || rawMethods.length > CATALOG_LIMITS.methods) invalid("每篇公开文献最多包含 40 张图表和 40 条计算步骤。");
  const figures = rawFigures.map((value) => figureInfo(value, id, paper.pages)), methods = rawMethods.map((value) => methodInfo(value, id, paper.pages));
  for (const rows of [figures, methods]) if (new Set(rows.map((row) => row.id)).size !== rows.length) invalid("图表或方法标识不能重复。");
  const images = /* @__PURE__ */ Object.create(null), blobs = [];
  let totalImages = 0;
  for (let index = 0; index < figures.length; index++) {
    const value = rawFigures[index].image;
    if (value === void 0 || value === null || value === "") continue;
    const image = decodeImage(value);
    totalImages += image.bytes.length;
    if (totalImages > CATALOG_LIMITS.totalImageBytes) throw new CatalogError(413, "CATALOG_IMAGES_TOO_LARGE", "每篇公开文献的图像合计不能超过 5 MiB。");
    const sha256 = await hash(image.bytes);
    images[figures[index].id] = { sha256, size: image.bytes.length, contentType: image.contentType, width: image.width, height: image.height };
    blobs.push({ ...image, sha256, size: image.bytes.length });
  }
  const pdfMeta = { sha256: await hash(pdf), size: pdf.length, contentType: "application/pdf" }, content = { paper, figures, methods, pdf: pdfMeta, images }, revision = await hash(encoder.encode(JSON.stringify(content))), current = await load(bucket, id);
  if (current.record?.published && current.record.revision === revision) return json({ published: true, unchanged: true, entry: entry(current.record) });
  if (snapshot.expectedRevision !== void 0 && snapshot.expectedRevision !== (current.record?.published ? current.record.revision : null)) throw new CatalogError(409, "CATALOG_CONFLICT", "公开文献已被更新，请刷新后重新审阅再发布。");
  const onlyIf = condition(current), record = { schemaVersion: 1, id, published: true, revision, updatedAt: (/* @__PURE__ */ new Date()).toISOString(), ...content }, body = JSON.stringify(record);
  if (encoder.encode(body).length > MAX_RECORD_BYTES) throw new CatalogError(413, "CATALOG_METADATA_TOO_LARGE", "文献文字信息过长，请缩减后再发布。");
  for (const blob of [{ ...pdfMeta, bytes: pdf }, ...blobs]) await storeBlob(bucket, blob);
  const saved = await bucket.put(recordKey(id), body, { onlyIf, httpMetadata: { contentType: "application/json" } });
  if (saved === null) {
    const latest = (await load(bucket, id)).record;
    if (latest?.published && latest.revision === revision) return json({ published: true, unchanged: true, entry: entry(latest) });
    throw new CatalogError(409, "CATALOG_CONFLICT", "公开文献刚刚被另一请求更新，请刷新后重试。");
  }
  return json({ published: true, unchanged: false, entry: entry(record) }, current.record?.published ? 200 : 201);
}
async function withdraw(request, bucket, id) {
  const current = await load(bucket, id);
  if (!current.record?.published) return json({ unpublished: true, id, changed: false });
  const expected = request.headers.get("If-Match");
  if (expected && expected.replace(/^"|"$/g, "") !== current.record.revision) throw new CatalogError(409, "CATALOG_CONFLICT", "公开文献已更新，请刷新后再撤回。");
  const record = { schemaVersion: 1, id, published: false, revision: await hash(encoder.encode("withdraw:" + id + ":" + current.record.revision)), updatedAt: (/* @__PURE__ */ new Date()).toISOString() }, saved = await bucket.put(recordKey(id), JSON.stringify(record), { onlyIf: condition(current), httpMetadata: { contentType: "application/json" } });
  if (saved === null) {
    const latest = (await load(bucket, id)).record;
    if (!latest?.published) return json({ unpublished: true, id, changed: false });
    throw new CatalogError(409, "CATALOG_CONFLICT", "公开文献刚刚更新，撤回尚未完成，请刷新后重试。");
  }
  return json({ unpublished: true, id, changed: true });
}
async function list(request, bucket) {
  if (typeof bucket.list !== "function") throw new CatalogError(503, "CATALOG_STORAGE_NOT_CONFIGURED", "公开文献列表存储尚未配置。");
  const cursor = new URL(request.url).searchParams.get("cursor");
  if (cursor && cursor.length > 2048) invalid("分页标识无效。");
  const rows = await bucket.list({ prefix: RECORD_PREFIX, limit: 20, ...cursor ? { cursor } : {} });
  const entries = [];
  for (const row of rows.objects || []) {
    if (typeof row.key !== "string" || !row.key.startsWith(RECORD_PREFIX) || !row.key.endsWith(".json")) continue;
    const id = row.key.slice(RECORD_PREFIX.length, -5);
    if (!validId(id)) continue;
    const record = (await load(bucket, id)).record;
    if (record?.published) entries.push(entry(record));
  }
  entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return json({ entries, nextCursor: rows.truncated ? rows.cursor : null });
}
async function binary(request, bucket, record, imageId) {
  const metadata = imageId === null ? record.pdf : Object.hasOwn(record.images, imageId) ? record.images[imageId] : null;
  if (!metadata || !SHA.test(metadata.sha256)) throw new CatalogError(404, "CATALOG_FILE_NOT_FOUND", "未找到已公开的文献文件。");
  const file = await bucket.get(blobKey(metadata.sha256));
  if (!file || Number.isFinite(file.size) && file.size !== metadata.size) throw new CatalogError(503, "CATALOG_FILE_UNAVAILABLE", "公开文献文件暂时不可用，请稍后重试。");
  const type = imageId === null ? "application/pdf" : metadata.contentType;
  if (!["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(type) || imageId !== null && type === "application/pdf") throw new CatalogError(503, "CATALOG_FILE_INVALID", "公开文件类型无效。");
  return new Response(request.method === "HEAD" ? null : file.body, { headers: { "Content-Type": type, "Content-Length": String(metadata.size), "Content-Disposition": imageId === null ? 'inline; filename="paper.pdf"' : "inline", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Accept-Ranges": "none" } });
}
export async function handleCatalog(request, env = {}) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/catalog" && !url.pathname.startsWith("/api/catalog/")) return null;
  if (env.CHEMLENS_PRIVATE_LIBRARY === '1' && ['POST', 'DELETE'].includes(request.method)) {
    return json({error:{code:'CATALOG_PRIVATE_LIBRARY',message:'私人库已关闭对外发布操作。'}},403);
  }
  try {
    const parts = url.pathname.slice("/api/catalog".length).split("/").filter(Boolean), id = parts[0];
    if (!parts.length) {
      if (request.method === "GET") return await list(request, storage(env));
      if (request.method === "POST") {
        admin(request, env);
        return await publish(request, storage(env, true));
      }
      return json({ error: { code: "METHOD_NOT_ALLOWED", message: "该接口仅支持 GET 与 POST。" } }, 405, { Allow: "GET, POST" });
    }
    if (!validId(id)) throw new CatalogError(404, "CATALOG_NOT_FOUND", "未找到公开文献。");
    if (parts.length === 1 && request.method === "DELETE") {
      admin(request, env);
      return await withdraw(request, storage(env, true), id);
    }
    let figureId;
    try {
      figureId = parts[2] === void 0 ? null : decodeURIComponent(parts[2]);
    } catch {
      figureId = null;
    }
    const file = parts.length === 2 && parts[1] === "pdf", figure = parts.length === 3 && parts[1] === "figures" && validRowId(figureId);
    if (parts.length !== 1 && !file && !figure) throw new CatalogError(404, "CATALOG_NOT_FOUND", "未找到公开文献。");
    if (!["GET", "HEAD"].includes(request.method)) return json({ error: { code: "METHOD_NOT_ALLOWED", message: "该接口不支持此操作。" } }, 405, { Allow: parts.length === 1 ? "GET, DELETE" : "GET, HEAD" });
    const bucket = storage(env), record = (await load(bucket, id)).record;
    if (!record?.published) throw new CatalogError(404, "CATALOG_NOT_FOUND", "未找到公开文献。");
    if (parts.length === 1) {
      if (request.method === "HEAD") return new Response(null, { headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" } });
      return json({ entry: entry(record) });
    }
    return await binary(request, bucket, record, file ? null : figureId);
  } catch (error) {
    return failure(error, request.method === "HEAD");
  }
}
