#!/usr/bin/env node
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const ROOT = __dirname;
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT) || 4176;
const ADMIN_TOKEN = process.env.PORTFOLIO_ADMIN_TOKEN || "";
const MAX_UPLOAD_MB = Math.min(
  2048,
  Math.max(1, Number(process.env.PORTFOLIO_MAX_UPLOAD_MB) || 200),
);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const LOOPBACK_HOST = ["127.0.0.1", "localhost", "::1"].includes(HOST);
const STORAGE_DIR = process.env.PORTFOLIO_STORAGE_DIR
  ? path.resolve(process.env.PORTFOLIO_STORAGE_DIR)
  : path.join(ROOT, "data");
const WORKS_FILE = path.join(STORAGE_DIR, "works.json");
const UPLOADS_DIR = path.join(STORAGE_DIR, "uploads");
const ARCHIVE_DIR = path.join(UPLOADS_DIR, "_archive");
const TEXT_HISTORY_DIR = path.join(STORAGE_DIR, "text-history");
const TEXT_HISTORY_REVISIONS_DIR = path.join(TEXT_HISTORY_DIR, "revisions");
const TEXT_HISTORY_INDEX_FILE = path.join(TEXT_HISTORY_DIR, "index.json");
const TEXT_HISTORY_TIMELINE_FILE = path.join(TEXT_HISTORY_DIR, "timeline.md");
const ASSETS_DIR = path.join(ROOT, "assets");

const SOURCE_EXTENSIONS = new Set([
  "docx",
  "pdf",
  "psd",
  "indd",
  "png",
  "jpg",
  "jpeg",
  "mp4",
  "mov",
  "webm",
  "m4v",
]);
const COVER_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);
const PREVIEW_EXTENSIONS = new Set(["png", "jpg", "jpeg", "pdf"]);
const CATEGORIES = new Set(["writing", "visual", "document", "video"]);
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".psd": "image/vnd.adobe.photoshop",
  ".indd": "application/x-indesign",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4v": "video/x-m4v",
  ".ico": "image/x-icon",
};

const PUBLIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/studio.html", "studio.html"],
  ["/styles.css", "styles.css"],
  ["/studio.css", "studio.css"],
  ["/app.js", "app.js"],
  ["/studio.js", "studio.js"],
  ["/data/works.json", "data/works.json"],
]);

fs.mkdirSync(STORAGE_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(TEXT_HISTORY_REVISIONS_DIR, { recursive: true });

function baseHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  baseHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.setHeader("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(extraHeaders)) {
    res.setHeader(name, value);
  }
  res.end(body);
}

function sendText(res, status, message) {
  if (res.writableEnded) return;
  const body = Buffer.from(message, "utf8");
  baseHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Length", body.length);
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

function httpError(status, message, code = "") {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function isLoopbackAddress(address) {
  if (!address) return false;
  return (
    address === "::1" ||
    address === "127.0.0.1" ||
    address.startsWith("127.") ||
    address.startsWith("::ffff:127.")
  );
}

function isAuthorized(req) {
  if (ADMIN_TOKEN) {
    const supplied = String(req.headers["x-admin-token"] || "");
    const a = Buffer.from(supplied);
    const b = Buffer.from(ADMIN_TOKEN);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return LOOPBACK_HOST && isLoopbackAddress(req.socket.remoteAddress);
}

function requireWriteAccess(req, res) {
  if (isAuthorized(req)) return true;
  if (ADMIN_TOKEN) {
    sendJson(res, 401, { error: "管理口令缺失或不正确。", code: "AUTH_REQUIRED" });
  } else {
    sendJson(res, 403, {
      error: "服务端未在本机运行且未设置 PORTFOLIO_ADMIN_TOKEN，写入功能已禁用。",
      code: "WRITE_DISABLED",
    });
  }
  return false;
}

function readJsonBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(httpError(413, "请求内容过大。", "PAYLOAD_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(httpError(400, "请求内容不是有效的 JSON。", "INVALID_JSON"));
      }
    });
    req.on("error", reject);
    req.on("aborted", () => reject(httpError(400, "请求已中断。", "REQUEST_ABORTED")));
  });
}

function readData() {
  let raw;
  try {
    raw = fs.readFileSync(WORKS_FILE, "utf8");
  } catch {
    throw httpError(500, "无法读取作品数据文件。", "DATA_READ_FAILED");
  }
  try {
    const parsed = JSON.parse(raw);
    return {
      site: parsed && typeof parsed.site === "object" && parsed.site ? parsed.site : {},
      works: parsed && Array.isArray(parsed.works) ? parsed.works : [],
    };
  } catch {
    throw httpError(500, "作品数据文件格式损坏，请从备份恢复。", "DATA_CORRUPTED");
  }
}

function writeData(data) {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  const tempFile = `${WORKS_FILE}.${process.pid}.tmp`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(tempFile, serialized, "utf8");
  fs.renameSync(tempFile, WORKS_FILE);
}

const HISTORY_SITE_FIELDS = [
  ["brand", "作品集名称"],
  ["brandEn", "英文标识"],
  ["owner", "署名"],
  ["role", "身份描述"],
  ["tagline", "首页主标题"],
  ["heroWorkId", "网页首图封面"],
  ["intro", "首页简介"],
  ["aboutTitle", "关于我标题"],
  ["about", "关于我正文"],
  ["email", "联系邮箱"],
  ["location", "所在地"],
  ["availability", "合作状态"],
];

const HISTORY_WORK_FIELDS = [
  ["title", "标题"],
  ["subtitle", "副标题"],
  ["category", "分类"],
  ["year", "年份"],
  ["role", "创作角色"],
  ["description", "作品介绍"],
  ["excerpt", "摘录或短句"],
  ["tags", "标签"],
  ["featured", "精选状态"],
];

const HISTORY_ACTION_LABELS = {
  baseline: "初始存档",
  "create-work": "新建作品",
  "edit-work": "编辑作品",
  "delete-work": "删除作品",
  "reorder-works": "调整顺序",
  "update-site": "站点资料",
  "restore-text": "恢复文字",
};

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function valuesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function historySiteValue(site, field) {
  if (field === "about") {
    return Array.isArray(site?.about) ? [...site.about] : [];
  }
  return typeof site?.[field] === "string" ? site[field] : "";
}

function historyWorkValue(work, field) {
  if (field === "tags") {
    return Array.isArray(work?.tags) ? [...work.tags] : [];
  }
  if (field === "featured") return Boolean(work?.featured);
  return typeof work?.[field] === "string" ? work[field] : "";
}

function extractHistoryTextState(data) {
  const site = {};
  for (const [field] of HISTORY_SITE_FIELDS) {
    site[field] = historySiteValue(data?.site || {}, field);
  }
  const works = Array.isArray(data?.works)
    ? data.works.map((work) => {
        const entry = { id: String(work.id || "") };
        for (const [field] of HISTORY_WORK_FIELDS) {
          entry[field] = historyWorkValue(work, field);
        }
        return entry;
      })
    : [];
  return { site, works };
}

function diffHistoryText(before, after) {
  const changes = [];
  const beforeSite = before?.site || {};
  const afterSite = after?.site || {};

  for (const [field, label] of HISTORY_SITE_FIELDS) {
    if (!valuesEqual(beforeSite[field], afterSite[field])) {
      changes.push({
        scope: "site",
        targetType: "site",
        targetId: "site",
        targetTitle: "站点资料",
        field,
        label,
        before: cloneJson(beforeSite[field]),
        after: cloneJson(afterSite[field]),
      });
    }
  }

  const beforeWorks = Array.isArray(before?.works) ? before.works : [];
  const afterWorks = Array.isArray(after?.works) ? after.works : [];
  const beforeById = new Map(beforeWorks.map((work) => [work.id, work]));
  const afterById = new Map(afterWorks.map((work) => [work.id, work]));

  for (const work of afterWorks) {
    const previous = beforeById.get(work.id);
    if (!previous) {
      changes.push({
        scope: "work",
        targetType: "work",
        targetId: work.id,
        targetTitle: work.title || "未命名作品",
        field: "work",
        label: "新增作品",
        before: "",
        after: work.title || "未命名作品",
      });
      continue;
    }
    for (const [field, label] of HISTORY_WORK_FIELDS) {
      if (!valuesEqual(previous[field], work[field])) {
        changes.push({
          scope: "work",
          targetType: "work",
          targetId: work.id,
          targetTitle: work.title || previous.title || "未命名作品",
          field,
          label,
          before: cloneJson(previous[field]),
          after: cloneJson(work[field]),
        });
      }
    }
  }

  for (const work of beforeWorks) {
    if (!afterById.has(work.id)) {
      changes.push({
        scope: "work",
        targetType: "work",
        targetId: work.id,
        targetTitle: work.title || "未命名作品",
        field: "work",
        label: "删除作品",
        before: work.title || "未命名作品",
        after: "",
      });
    }
  }

  const beforeOrder = beforeWorks.map((work) => work.id);
  const afterOrder = afterWorks.map((work) => work.id);
  if (!valuesEqual(beforeOrder, afterOrder)) {
    changes.push({
      scope: "order",
      targetType: "order",
      targetId: "order",
      targetTitle: "作品顺序",
      field: "order",
      label: "主页作品顺序",
      before: beforeWorks.map((work) => work.title || "未命名作品"),
      after: afterWorks.map((work) => work.title || "未命名作品"),
    });
  }

  return changes;
}

function formatHistoryDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso || "");
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
}

function readHistoryIndex() {
  if (!fs.existsSync(TEXT_HISTORY_INDEX_FILE)) {
    return { version: 1, latestId: null, revisions: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(TEXT_HISTORY_INDEX_FILE, "utf8"));
    return {
      version: 1,
      latestId: parsed.latestId || null,
      revisions: Array.isArray(parsed.revisions) ? parsed.revisions : [],
    };
  } catch {
    throw httpError(500, "文字存档索引损坏，请检查 data/text-history/index.json。", "HISTORY_CORRUPTED");
  }
}

function writeHistoryIndex(index) {
  fs.mkdirSync(TEXT_HISTORY_DIR, { recursive: true });
  const tempFile = `${TEXT_HISTORY_INDEX_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tempFile, `${JSON.stringify(index, null, 2)}\n`, "utf8");
  fs.renameSync(tempFile, TEXT_HISTORY_INDEX_FILE);
}

function renderHistoryTimeline(index) {
  const lines = [
    "# 作品集文字修改记录",
    "",
    "> 自动记录站点资料与作品的文字、元数据和顺序，不复制图片、PDF、PSD、INDD、DOCX 等原始文件。",
    "",
  ];
  for (const revision of index.revisions) {
    lines.push(`## ${formatHistoryDate(revision.createdAt)} · ${revision.actionLabel}`, "");
    lines.push(`- 摘要：${revision.summary}`);
    if (Array.isArray(revision.fields) && revision.fields.length) {
      const labels = revision.fields.map((field) => `${field.targetTitle} / ${field.label}`);
      lines.push(`- 修改字段：${labels.join("、")}`);
    }
    if (revision.note) lines.push(`- 说明：${revision.note}`);
    lines.push(`- 存档文件：revisions/${revision.id}.json`, "");
  }
  return `${lines.join("\n")}\n`;
}

function writeHistoryTimeline(index) {
  fs.mkdirSync(TEXT_HISTORY_DIR, { recursive: true });
  const tempFile = `${TEXT_HISTORY_TIMELINE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tempFile, renderHistoryTimeline(index), "utf8");
  fs.renameSync(tempFile, TEXT_HISTORY_TIMELINE_FILE);
}

function recordHistory({
  action,
  target = {},
  beforeData,
  afterData,
  summary = "",
  note = "",
  baseline = false,
}) {
  const before = extractHistoryTextState(beforeData);
  const after = extractHistoryTextState(afterData);
  const changes = diffHistoryText(before, after);
  if (!baseline && changes.length === 0) return null;

  const createdAt = new Date().toISOString();
  const id = `rev-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
  const fields = [];
  const seenFields = new Set();
  for (const change of changes) {
    const key = `${change.scope}|${change.targetId}|${change.field}`;
    if (seenFields.has(key)) continue;
    seenFields.add(key);
    fields.push({
      scope: change.scope,
      targetType: change.targetType,
      targetId: change.targetId,
      targetTitle: change.targetTitle,
      field: change.field,
      label: change.label,
    });
  }

  const meta = {
    id,
    createdAt,
    action,
    actionLabel: HISTORY_ACTION_LABELS[action] || action,
    summary: summary || HISTORY_ACTION_LABELS[action] || "文字修改",
    target: {
      type: String(target.type || "site"),
      id: String(target.id || "site"),
      title: String(target.title || "作品集文字"),
    },
    fields,
    changeCount: changes.length,
    orderChanged: changes.some((change) => change.scope === "order"),
    isBaseline: Boolean(baseline),
    note: cleanSingleLine(note, 300),
  };
  const revision = {
    version: 1,
    meta,
    before,
    after,
    changes,
  };

  fs.mkdirSync(TEXT_HISTORY_REVISIONS_DIR, { recursive: true });
  const revisionFile = path.join(TEXT_HISTORY_REVISIONS_DIR, `${id}.json`);
  fs.writeFileSync(revisionFile, `${JSON.stringify(revision, null, 2)}\n`, "utf8");

  const index = readHistoryIndex();
  index.revisions.unshift(meta);
  index.latestId = id;
  writeHistoryIndex(index);
  writeHistoryTimeline(index);
  return meta;
}

function saveDataWithHistory(beforeData, nextData, meta) {
  writeData(nextData);
  try {
    return recordHistory({
      ...meta,
      beforeData,
      afterData: nextData,
    });
  } catch (error) {
    console.error("写入文字存档失败：", error.message);
    return null;
  }
}

function ensureHistoryBaseline() {
  fs.mkdirSync(TEXT_HISTORY_REVISIONS_DIR, { recursive: true });
  const index = readHistoryIndex();
  if (index.revisions.length > 0) return;
  const data = readData();
  recordHistory({
    action: "baseline",
    baseline: true,
    target: { type: "site", id: "site", title: "初始文字存档" },
    summary: `初始文字存档（${data.works.length} 件作品）`,
    note: "这是启用文字存档时的初始版本，只包含站点与作品的文字、元数据和顺序。",
    beforeData: data,
    afterData: data,
  });
}

function ensureHeroSelection() {
  const data = readData();
  const current = typeof data.site.heroWorkId === "string" ? data.site.heroWorkId : "";
  const isValid = current && data.works.some((work) => work.id === current && work.cover);
  if (isValid) return;
  const fallback =
    data.works.find((work) => work.featured && work.cover) ||
    data.works.find((work) => work.cover) ||
    null;
  data.site.heroWorkId = fallback ? fallback.id : "";
  writeData(data);
}

function loadHistoryRevision(id) {
  if (!/^rev-[a-zA-Z0-9-]+$/.test(id)) {
    throw httpError(400, "文字存档 ID 不正确。", "INVALID_HISTORY_ID");
  }
  const revisionFile = path.join(TEXT_HISTORY_REVISIONS_DIR, `${id}.json`);
  if (!fs.existsSync(revisionFile)) {
    throw httpError(404, "没有找到这份文字存档。", "HISTORY_NOT_FOUND");
  }
  try {
    return JSON.parse(fs.readFileSync(revisionFile, "utf8"));
  } catch {
    throw httpError(500, "文字存档文件损坏。", "HISTORY_CORRUPTED");
  }
}

function restoreHistoryText(currentData, snapshot) {
  const restored = cloneJson(currentData);
  restored.site = restored.site && typeof restored.site === "object" ? restored.site : {};
  const snapshotSite = snapshot?.site || {};
  for (const [field] of HISTORY_SITE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(snapshotSite, field)) {
      restored.site[field] = cloneJson(snapshotSite[field]);
    }
  }

  const currentById = new Map(
    (Array.isArray(restored.works) ? restored.works : []).map((work) => [work.id, work]),
  );
  const snapshotWorks = Array.isArray(snapshot?.works) ? snapshot.works : [];
  const restoredWorkIds = new Set();
  const skippedWorks = [];

  for (const snapshotWork of snapshotWorks) {
    const currentWork = currentById.get(snapshotWork.id);
    if (!currentWork) {
      skippedWorks.push(snapshotWork.title || snapshotWork.id);
      continue;
    }
    for (const [field] of HISTORY_WORK_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(snapshotWork, field)) {
        currentWork[field] = cloneJson(snapshotWork[field]);
      }
    }
    restoredWorkIds.add(snapshotWork.id);
  }

  const remaining = [...restored.works];
  const remainingById = new Map(remaining.map((work) => [work.id, work]));
  const ordered = [];
  for (const snapshotWork of snapshotWorks) {
    if (!remainingById.has(snapshotWork.id)) continue;
    ordered.push(remainingById.get(snapshotWork.id));
    remainingById.delete(snapshotWork.id);
  }
  for (const work of remaining) {
    if (remainingById.has(work.id)) ordered.push(work);
  }
  restored.works = ordered;

  return {
    data: restored,
    restoredWorks: restoredWorkIds.size,
    skippedWorks,
  };
}

function cleanText(value, maxLength = 1000, preserveNewlines = false) {
  if (typeof value !== "string") return "";
  const controlPattern = preserveNewlines
    ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
    : /[\u0000-\u001F\u007F]/g;
  return value.replace(controlPattern, "").trim().slice(0, maxLength);
}

function cleanUrl(value) {
  if (typeof value !== "string") return null;
  const url = value.trim();
  const isLocalAsset =
    url.startsWith("/uploads/") ||
    url.startsWith("assets/") ||
    url.startsWith("/assets/");
  let isRemoteAsset = false;
  if (/^https:\/\//i.test(url) && !/[\s"'<>]/.test(url)) {
    try {
      isRemoteAsset = new URL(url).protocol === "https:";
    } catch {
      isRemoteAsset = false;
    }
  }
  if ((!isLocalAsset && !isRemoteAsset) || (isLocalAsset && url.includes(".."))) return null;
  return url.slice(0, 1200);
}

function cleanSingleLine(value, maxLength) {
  return cleanText(value, maxLength, false).replace(/\s+/g, " ");
}

function extensionOf(filename) {
  const clean = String(filename || "").toLowerCase();
  const lastDot = clean.lastIndexOf(".");
  return lastDot >= 0 ? clean.slice(lastDot + 1) : "";
}

function labelForFormat(format) {
  if (format === "jpeg") return "JPG / JPEG";
  return String(format || "FILE").toUpperCase();
}

function generateWorkId() {
  return `work-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

function normalizeWork(input, existing = null) {
  const source = input && typeof input === "object" ? input : {};
  const base = existing || {};
  const title = cleanSingleLine(source.title ?? base.title, 120);
  if (!title) throw httpError(400, "作品标题不能为空。", "INVALID_TITLE");

  let format = cleanSingleLine(source.format ?? base.format, 10).toLowerCase();
  if (!SOURCE_EXTENSIONS.has(format)) {
    const urlFormat = extensionOf(source.sourceUrl ?? base.sourceUrl);
    format = SOURCE_EXTENSIONS.has(urlFormat) ? urlFormat : "pdf";
  }

  let category = cleanSingleLine(source.category ?? base.category, 20).toLowerCase();
  if (!CATEGORIES.has(category)) category = "visual";

  let tags = source.tags ?? base.tags ?? [];
  if (!Array.isArray(tags)) tags = [];
  tags = tags
    .map((tag) => cleanSingleLine(tag, 30))
    .filter(Boolean)
    .filter((tag, index, array) => array.indexOf(tag) === index)
    .slice(0, 8);

  const previewTypeRaw = source.previewType ?? base.previewType ?? null;
  const previewType = ["pdf", "image", "cover"].includes(previewTypeRaw)
    ? previewTypeRaw
    : null;
  const featured =
    Object.prototype.hasOwnProperty.call(source, "featured")
      ? Boolean(source.featured)
      : Boolean(base.featured);
  const cover = cleanUrl(source.cover ?? base.cover);
  const coverUnchanged = Boolean(base.cover) && cover === base.cover;
  const coverLarge = cleanUrl(
    source.coverLarge ?? (coverUnchanged ? base.coverLarge : null),
  );
  const displayWidthValue = Number(
    source.displayWidth ?? (coverUnchanged ? base.displayWidth : 0),
  );
  const displayHeightValue = Number(
    source.displayHeight ?? (coverUnchanged ? base.displayHeight : 0),
  );
  const displayWidth =
    Number.isFinite(displayWidthValue) && displayWidthValue > 0
      ? Math.round(displayWidthValue)
      : 0;
  const displayHeight =
    Number.isFinite(displayHeightValue) && displayHeightValue > 0
      ? Math.round(displayHeightValue)
      : 0;

  return {
    id: base.id || generateWorkId(),
    title,
    subtitle: cleanSingleLine(source.subtitle ?? base.subtitle, 240),
    category,
    format,
    formatLabel: cleanSingleLine(source.formatLabel ?? base.formatLabel, 20) || labelForFormat(format),
    year: cleanSingleLine(source.year ?? base.year, 20) || String(new Date().getFullYear()),
    role: cleanSingleLine(source.role ?? base.role, 120),
    description: cleanText(source.description ?? base.description, 4000, true),
    excerpt: cleanText(source.excerpt ?? base.excerpt, 1000, true),
    tags,
    cover,
    coverLarge,
    displayWidth,
    displayHeight,
    coverAlt: cleanSingleLine(source.coverAlt ?? base.coverAlt, 200) || `${title} 作品封面`,
    featured,
    date: cleanSingleLine(source.date ?? base.date, 30),
    filename: cleanSingleLine(source.filename ?? base.filename, 240) || `${title}.${format}`,
    sourceSize: cleanSingleLine(source.sourceSize ?? base.sourceSize, 40),
    sourceUrl: cleanUrl(source.sourceUrl ?? base.sourceUrl),
    previewUrl: cleanUrl(source.previewUrl ?? base.previewUrl),
    previewType,
    demo:
      Object.prototype.hasOwnProperty.call(source, "demo")
        ? Boolean(source.demo)
        : Boolean(base.demo),
  };
}

function normalizeSite(input, existing = {}) {
  const source = input && typeof input === "object" ? input : {};
  const base = existing && typeof existing === "object" ? existing : {};
  const brand = cleanSingleLine(source.brand ?? base.brand, 40);
  const owner = cleanSingleLine(source.owner ?? base.owner, 60);
  const email = cleanSingleLine(source.email ?? base.email, 160);
  if (!brand) throw httpError(400, "作品集名称不能为空。", "INVALID_BRAND");
  if (!owner) throw httpError(400, "署名不能为空。", "INVALID_OWNER");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw httpError(400, "联系邮箱格式不正确。", "INVALID_EMAIL");
  }

  let about = source.about ?? base.about ?? [];
  if (!Array.isArray(about)) about = [];
  about = about.map((paragraph) => cleanText(paragraph, 800, true)).filter(Boolean).slice(0, 6);

  return {
    brand,
    brandEn: cleanSingleLine(source.brandEn ?? base.brandEn, 60),
    owner,
    role: cleanSingleLine(source.role ?? base.role, 100),
    tagline: cleanText(source.tagline ?? base.tagline, 80, true),
    heroWorkId: cleanSingleLine(source.heroWorkId ?? base.heroWorkId, 120),
    intro: cleanText(source.intro ?? base.intro, 500, true),
    aboutTitle: cleanSingleLine(source.aboutTitle ?? base.aboutTitle, 100),
    about,
    email,
    location: cleanSingleLine(source.location ?? base.location, 80),
    availability: cleanSingleLine(source.availability ?? base.availability, 120),
  };
}

function safeStoredFilename(url) {
  if (typeof url !== "string" || !url.startsWith("/uploads/")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(url.slice("/uploads/".length));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("/") || decoded.includes("\\") || decoded.includes("..")) {
    return null;
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(decoded)) return null;
  return decoded;
}

function archiveWorkFiles(work) {
  const filenames = new Set();
  [work.sourceUrl, work.previewUrl, work.cover].forEach((url) => {
    const filename = safeStoredFilename(url);
    if (filename) filenames.add(filename);
  });
  if (!filenames.size) return;

  const safeId = String(work.id || "work").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
  const destination = path.join(ARCHIVE_DIR, `${Date.now()}-${safeId}`);
  fs.mkdirSync(destination, { recursive: true });

  filenames.forEach((filename) => {
    const source = path.join(UPLOADS_DIR, filename);
    if (!fs.existsSync(source)) return;
    fs.renameSync(source, path.join(destination, filename));
  });
}

async function handleUpload(req, res, url) {
  const purpose = url.searchParams.get("purpose") || "";
  const originalName = cleanSingleLine(
    String(url.searchParams.get("filename") || "").replace(/^.*[\\/]/, ""),
    240,
  );
  const ext = extensionOf(originalName);

  if (!["source", "cover", "preview"].includes(purpose)) {
    throw httpError(400, "上传用途不正确。", "INVALID_PURPOSE");
  }

  const allowed =
    purpose === "source"
      ? SOURCE_EXTENSIONS
      : purpose === "cover"
        ? COVER_EXTENSIONS
        : PREVIEW_EXTENSIONS;

  if (!allowed.has(ext)) {
    throw httpError(
      415,
      `不支持的文件格式。允许：${Array.from(allowed).map((item) => `.${item}`).join("、")}`,
      "UNSUPPORTED_FORMAT",
    );
  }

  const declaredSize = Number(req.headers["content-length"] || 0);
  if (declaredSize > MAX_UPLOAD_BYTES) {
    res.setHeader("Connection", "close");
    throw httpError(413, `文件超过 ${MAX_UPLOAD_MB} MB 上限。`, "FILE_TOO_LARGE");
  }

  const storedName = `${Date.now().toString(36)}-${crypto.randomBytes(8).toString("hex")}.${ext}`;
  const tempPath = path.join(UPLOADS_DIR, `${storedName}.part`);
  const finalPath = path.join(UPLOADS_DIR, storedName);
  let size = 0;

  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) {
        callback(httpError(413, `文件超过 ${MAX_UPLOAD_MB} MB 上限。`, "FILE_TOO_LARGE"));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(req, limiter, fs.createWriteStream(tempPath, { flags: "wx" }));
    if (size === 0) throw httpError(400, "不能上传空文件。", "EMPTY_FILE");
    fs.renameSync(tempPath, finalPath);
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup failures for the partial upload.
    }
    throw error;
  }

  return {
    url: `/uploads/${storedName}`,
    filename: originalName,
    storedName,
    size,
    ext,
  };
}

function serveFile(req, res, filePath, cacheControl) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendText(res, 404, "Not Found");
    return;
  }
  if (!stat.isFile()) {
    sendText(res, 404, "Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  baseHeaders(res);
  res.setHeader("Content-Type", contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", cacheControl);

  if (ext === ".pdf" || IMAGE_EXTENSIONS.has(ext.slice(1))) {
    res.setHeader("Content-Disposition", "inline");
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader));
    if (!match || (!match[1] && !match[2])) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${stat.size}`);
      res.end();
      return;
    }

    let start;
    let end;
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      start = Math.max(0, stat.size - suffixLength);
      end = stat.size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${stat.size}`);
      res.end();
      return;
    }

    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    res.setHeader("Content-Length", end - start + 1);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on("error", () => res.destroy());
    stream.pipe(res);
    return;
  }

  res.statusCode = 200;
  res.setHeader("Content-Length", stat.size);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

function resolvePublicFile(decodedPathname) {
  if (PUBLIC_FILES.has(decodedPathname)) {
    return path.join(ROOT, PUBLIC_FILES.get(decodedPathname));
  }

  if (decodedPathname.startsWith("/assets/")) {
    const candidate = path.resolve(ROOT, `.${decodedPathname}`);
    if (candidate.startsWith(`${ASSETS_DIR}${path.sep}`) && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveUploadFile(decodedPathname) {
  if (!decodedPathname.startsWith("/uploads/")) return null;
  const rest = decodedPathname.slice("/uploads/".length);
  if (!rest || rest.includes("/") || rest.includes("\\") || rest.includes("..")) return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(rest)) return null;
  const candidate = path.join(UPLOADS_DIR, rest);
  return fs.existsSync(candidate) ? candidate : null;
}

async function handleApi(req, res, url, decodedPathname) {
  const method = req.method || "GET";

  if (decodedPathname === "/api/health" && method === "GET") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (decodedPathname === "/api/config" && method === "GET") {
    const requiresToken = Boolean(ADMIN_TOKEN);
    const writesEnabled = Boolean(ADMIN_TOKEN) || LOOPBACK_HOST;
    sendJson(res, 200, {
      connected: true,
      requiresToken,
      writesEnabled,
      maxUploadMb: MAX_UPLOAD_MB,
    });
    return;
  }

  if (decodedPathname === "/api/auth/verify" && method === "POST") {
    if (!isAuthorized(req)) {
      if (ADMIN_TOKEN) {
        sendJson(res, 401, { error: "管理口令不正确。", code: "AUTH_REQUIRED" });
      } else {
        sendJson(res, 403, { error: "当前写入功能已禁用。", code: "WRITE_DISABLED" });
      }
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  if (decodedPathname === "/api/works" && method === "GET") {
    sendJson(res, 200, readData());
    return;
  }

  if (decodedPathname === "/api/history" && method === "GET") {
    if (!requireWriteAccess(req, res)) return;
    const index = readHistoryIndex();
    sendJson(res, 200, {
      revisions: index.revisions,
      latestId: index.latestId,
      timelineFile: "data/text-history/timeline.md",
    });
    return;
  }

  const historyDetailMatch = /^\/api\/history\/([^/]+)$/.exec(decodedPathname);
  if (historyDetailMatch && method === "GET") {
    if (!requireWriteAccess(req, res)) return;
    let revisionId;
    try {
      revisionId = decodeURIComponent(historyDetailMatch[1]);
    } catch {
      throw httpError(400, "文字存档 ID 不正确。", "INVALID_HISTORY_ID");
    }
    sendJson(res, 200, loadHistoryRevision(revisionId));
    return;
  }

  const historyRestoreMatch = /^\/api\/history\/([^/]+)\/restore$/.exec(decodedPathname);
  if (historyRestoreMatch && method === "POST") {
    if (!requireWriteAccess(req, res)) return;
    let revisionId;
    try {
      revisionId = decodeURIComponent(historyRestoreMatch[1]);
    } catch {
      throw httpError(400, "文字存档 ID 不正确。", "INVALID_HISTORY_ID");
    }
    const body = await readJsonBody(req);
    const side = body.side === "before" ? "before" : body.side === "after" ? "after" : null;
    if (!side) throw httpError(400, "请选择恢复修改前或修改后的文字版本。", "INVALID_RESTORE_SIDE");
    const revision = loadHistoryRevision(revisionId);
    const current = readData();
    const beforeData = cloneJson(current);
    const restoredInfo = restoreHistoryText(current, revision[side]);
    const changes = diffHistoryText(
      extractHistoryTextState(beforeData),
      extractHistoryTextState(restoredInfo.data),
    );
    if (changes.length === 0) {
      sendJson(res, 200, {
        ok: true,
        restored: false,
        message: "当前文字已经与所选版本一致。",
        restoredWorks: 0,
        skippedWorks: [],
      });
      return;
    }

    const sideLabel = side === "before" ? "修改前" : "修改后";
    const history = saveDataWithHistory(beforeData, restoredInfo.data, {
      action: "restore-text",
      target: revision.meta.target,
      summary: `恢复文字至${sideLabel}：${revision.meta.summary}（${formatHistoryDate(revision.meta.createdAt)}）`,
      note: `已恢复 ${restoredInfo.restoredWorks} 件作品的文字与顺序；现有封面、附件和源文件链接未被替换。`,
    });
    sendJson(res, 200, {
      ok: true,
      restored: true,
      restoredWorks: restoredInfo.restoredWorks,
      skippedWorks: restoredInfo.skippedWorks,
      site: restoredInfo.data.site,
      works: restoredInfo.data.works,
      history,
    });
    return;
  }

  if (decodedPathname === "/api/site" && method === "PUT") {
    if (!requireWriteAccess(req, res)) return;
    const body = await readJsonBody(req);
    const data = readData();
    const beforeData = cloneJson(data);
    data.site = normalizeSite(body, data.site);
    if (
      data.site.heroWorkId &&
      !data.works.some((work) => work.id === data.site.heroWorkId && work.cover)
    ) {
      throw httpError(400, "所选网页封面作品不存在或没有封面。", "INVALID_HERO_WORK");
    }
    const history = saveDataWithHistory(beforeData, data, {
      action: "update-site",
      target: { type: "site", id: "site", title: "站点资料" },
      summary: "更新站点资料",
    });
    sendJson(res, 200, { site: data.site, history });
    return;
  }

  if (decodedPathname === "/api/upload" && method === "POST") {
    if (!requireWriteAccess(req, res)) return;
    const uploaded = await handleUpload(req, res, url);
    sendJson(res, 201, uploaded);
    return;
  }

  if (decodedPathname === "/api/works" && method === "POST") {
    if (!requireWriteAccess(req, res)) return;
    const body = await readJsonBody(req);
    const data = readData();
    const beforeData = cloneJson(data);
    const work = normalizeWork({ ...body, demo: false });
    data.works.unshift(work);
    const history = saveDataWithHistory(beforeData, data, {
      action: "create-work",
      target: { type: "work", id: work.id, title: work.title },
      summary: `新建《${work.title}》`,
    });
    sendJson(res, 201, { work, works: data.works, history });
    return;
  }

  if (decodedPathname === "/api/works/order" && method === "PUT") {
    if (!requireWriteAccess(req, res)) return;
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids) ? body.ids.map((id) => String(id)) : [];
    const data = readData();
    const beforeData = cloneJson(data);
    const uniqueIds = new Set(ids);
    if (ids.length !== data.works.length || uniqueIds.size !== data.works.length) {
      throw httpError(400, "排序列表必须包含全部作品且不能重复。", "INVALID_ORDER");
    }
    const worksById = new Map(data.works.map((work) => [work.id, work]));
    if (ids.some((id) => !worksById.has(id))) {
      throw httpError(400, "排序列表包含不存在的作品。", "INVALID_ORDER");
    }
    data.works = ids.map((id) => worksById.get(id));
    const history = saveDataWithHistory(beforeData, data, {
      action: "reorder-works",
      target: { type: "order", id: "order", title: "作品顺序" },
      summary: "调整作品顺序",
    });
    sendJson(res, 200, { works: data.works, history });
    return;
  }

  const workMatch = /^\/api\/works\/([^/]+)$/.exec(decodedPathname);
  if (workMatch) {
    let workId;
    try {
      workId = decodeURIComponent(workMatch[1]);
    } catch {
      throw httpError(400, "作品 ID 不正确。", "INVALID_ID");
    }
    const data = readData();
    const index = data.works.findIndex((work) => work.id === workId);

    if (method === "PUT") {
      if (!requireWriteAccess(req, res)) return;
      if (index < 0) throw httpError(404, "没有找到这件作品。", "WORK_NOT_FOUND");
      const body = await readJsonBody(req);
      const beforeData = cloneJson(data);
      const updated = normalizeWork(body, data.works[index]);
      data.works[index] = updated;
      if (
        data.site.heroWorkId === updated.id &&
        !updated.cover
      ) {
        const fallback = data.works.find((work) => work.id !== updated.id && work.cover);
        data.site.heroWorkId = fallback ? fallback.id : "";
      }
      const history = saveDataWithHistory(beforeData, data, {
        action: "edit-work",
        target: { type: "work", id: updated.id, title: updated.title },
        summary: `修改《${updated.title}》`,
      });
      sendJson(res, 200, { work: updated, history });
      return;
    }

    if (method === "DELETE") {
      if (!requireWriteAccess(req, res)) return;
      if (index < 0) throw httpError(404, "没有找到这件作品。", "WORK_NOT_FOUND");
      const beforeData = cloneJson(data);
      const [removed] = data.works.splice(index, 1);
      if (data.site.heroWorkId === removed.id) {
        const fallback = data.works.find((work) => work.cover);
        data.site.heroWorkId = fallback ? fallback.id : "";
      }
      try {
        archiveWorkFiles(removed);
      } catch (error) {
        console.error("归档作品文件失败：", error.message);
      }
      const history = saveDataWithHistory(beforeData, data, {
        action: "delete-work",
        target: { type: "work", id: removed.id, title: removed.title || "未命名作品" },
        summary: `删除《${removed.title || "未命名作品"}》`,
      });
      sendJson(res, 200, { ok: true, removedId: removed.id, history });
      return;
    }

    sendJson(res, 405, { error: "不支持的请求方法。" }, { Allow: "PUT, DELETE" });
    return;
  }

  sendJson(res, 404, { error: "接口不存在。", code: "NOT_FOUND" });
}

async function handleRequest(req, res) {
  const method = req.method || "GET";
  let url;
  let decodedPathname;
  try {
    url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    decodedPathname = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, "Bad Request");
    return;
  }

  if (decodedPathname === "/api" || decodedPathname.startsWith("/api/")) {
    await handleApi(req, res, url, decodedPathname);
    return;
  }

  if (method !== "GET" && method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    sendText(res, 405, "Method Not Allowed");
    return;
  }

  const uploadFile = resolveUploadFile(decodedPathname);
  if (uploadFile) {
    serveFile(req, res, uploadFile, "public, max-age=3600");
    return;
  }

  if (decodedPathname.startsWith("/uploads/")) {
    sendText(res, 404, "Not Found");
    return;
  }

  const publicFile = resolvePublicFile(decodedPathname);
  if (!publicFile || !fs.existsSync(publicFile)) {
    sendText(res, 404, "Not Found");
    return;
  }

  const cacheControl = decodedPathname.startsWith("/assets/")
    ? "public, max-age=3600"
    : "no-cache";
  serveFile(req, res, publicFile, cacheControl);
}

try {
  ensureHeroSelection();
} catch (error) {
  console.error("初始化网页封面失败：", error.message);
}

try {
  ensureHistoryBaseline();
} catch (error) {
  console.error("初始化文字存档失败：", error.message);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
    if (status >= 500) console.error(error);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if ((req.url || "").startsWith("/api/")) {
      sendJson(res, status, {
        error: status >= 500 ? "服务器内部错误。" : error.message || "请求失败。",
        code: error.code || "REQUEST_FAILED",
      });
    } else {
      sendText(res, status, status >= 500 ? "Internal Server Error" : error.message || "Request Failed");
    }
  });
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`端口 ${PORT} 已被占用。请设置其他端口，例如：PORT=4174 node server.js`);
  } else {
    console.error("服务启动失败：", error.message);
  }
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  const displayHost = HOST === "0.0.0.0" || HOST === "::" ? "127.0.0.1" : HOST;
  console.log(`\nMossField 作品集已启动`);
  console.log(`  作品主页：http://${displayHost}:${PORT}`);
  console.log(`  作品管理：http://${displayHost}:${PORT}/studio.html`);
  console.log(`  数据目录：${STORAGE_DIR}`);
  console.log(`  文字存档：${TEXT_HISTORY_DIR}`);
  if (ADMIN_TOKEN) {
    console.log("  写入保护：已启用管理口令");
  } else if (LOOPBACK_HOST) {
    console.log("  写入保护：仅本机可写入");
  } else {
    console.log("  写入保护：未设置 PORTFOLIO_ADMIN_TOKEN，写入功能已禁用");
  }
  console.log("");
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 2500).unref?.();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
