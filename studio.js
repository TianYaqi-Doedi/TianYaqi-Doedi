(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const sourceExtensions = ["docx", "pdf", "psd", "indd", "png", "jpg", "jpeg", "mp4", "mov", "webm", "m4v"];
  const coverExtensions = ["png", "jpg", "jpeg"];
  const previewExtensions = ["png", "jpg", "jpeg", "pdf"];
  const imageExtensions = new Set(["png", "jpg", "jpeg"]);
  const videoExtensions = new Set(["mp4", "mov", "webm", "m4v"]);
  const categoryLabels = {
    writing: "小说与文字",
    visual: "图像设计",
    document: "文档与版式",
    video: "视频剪辑",
  };
  const tokenKey = "mossfield-admin-token";

  const state = {
    data: { site: {}, works: [] },
    config: {
      connected: false,
      writesEnabled: false,
      requiresToken: false,
      maxUploadMb: 200,
    },
    token: "",
    files: { source: null, cover: null, preview: null },
    objectUrls: { cover: null, preview: null },
    editingId: null,
    editingWork: null,
    history: [],
    selectedHistoryId: null,
    historyCache: new Map(),
    busy: false,
    toastTimer: null,
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function safeUrl(value) {
    if (typeof value !== "string" || !value.trim()) return null;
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
    if (url.length > 1200) return null;
    return url;
  }

  function extensionOf(filename) {
    const parts = String(filename || "").toLowerCase().split(".");
    return parts.length > 1 ? parts.pop() : "";
  }

  function formatBytes(bytes) {
    const value = Number(bytes || 0);
    if (!Number.isFinite(value) || value <= 0) return "0 KB";
    if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function formatLabelForExtension(ext) {
    if (ext === "jpeg") return "JPG / JPEG";
    return String(ext || "FILE").toUpperCase();
  }

  function storageGet(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      // The page remains usable without session storage.
    }
  }

  function storageRemove(key) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // Ignore storage restrictions.
    }
  }

  function showToast(message) {
    const toast = $("#studioToast");
    if (!toast) return;
    window.clearTimeout(state.toastTimer);
    toast.textContent = message;
    toast.classList.add("is-visible");
    state.toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2800);
  }

  function setFormStatus(element, message, type = "") {
    if (!element) return;
    element.textContent = message;
    element.classList.remove("is-success", "is-error");
    if (type) element.classList.add(`is-${type}`);
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (state.token) headers.set("X-Admin-Token", state.token);

    const request = {
      method: options.method || "GET",
      headers,
      cache: "no-store",
    };

    if (Object.prototype.hasOwnProperty.call(options, "json")) {
      headers.set("Content-Type", "application/json");
      request.body = JSON.stringify(options.json);
    } else if (Object.prototype.hasOwnProperty.call(options, "body")) {
      request.body = options.body;
    }

    const response = await fetch(path, request);
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = new Error(payload?.error || `请求失败（${response.status}）`);
      error.status = response.status;
      error.code = payload?.code;
      throw error;
    }
    return payload;
  }

  async function loadConfig() {
    try {
      const response = await fetch("/api/config", { cache: "no-store" });
      if (!response.ok) throw new Error("not connected");
      const config = await response.json();
      state.config = {
        connected: true,
        writesEnabled: Boolean(config.writesEnabled),
        requiresToken: Boolean(config.requiresToken),
        maxUploadMb: Number(config.maxUploadMb) > 0 ? Number(config.maxUploadMb) : 200,
      };
    } catch {
      state.config = {
        connected: false,
        writesEnabled: false,
        requiresToken: false,
        maxUploadMb: 200,
      };
    }
  }

  async function loadPortfolioData() {
    if (state.config.connected) {
      const data = await api("/api/works");
      if (data && Array.isArray(data.works)) return data;
    }

    const response = await fetch("data/works.json", { cache: "no-store" });
    if (!response.ok) throw new Error("无法读取作品数据");
    const data = await response.json();
    if (!data || !Array.isArray(data.works)) throw new Error("作品数据格式不正确");
    return data;
  }

  function updateConnectionUI() {
    const status = $("#studioStatus");
    const statusText = $("#studioStatusText");
    const readonlyNotice = $("#readonlyNotice");
    const dropText = $("#sourceDropText");

    status.classList.remove("is-online", "is-offline");
    dropText.textContent = `支持 11 种格式 · 单文件最大 ${state.config.maxUploadMb} MB · 文件只保存在你的设备`;

    if (!state.config.connected) {
      status.classList.add("is-offline");
      statusText.textContent = "只读预览 · 未连接服务";
      readonlyNotice.hidden = false;
      return;
    }

    status.classList.add("is-online");
    readonlyNotice.hidden = true;
    if (state.config.requiresToken && !state.token) {
      statusText.textContent = "服务已连接 · 等待口令";
    } else {
      statusText.textContent = "本地服务已连接 · 可保存";
    }
  }

  function updateDetectedFormat(ext, options = {}) {
    const detected = $("#detectedFormat");
    const hint = $("#formatHint");
    if (!ext) {
      detected.textContent = "等待选择源文件";
      detected.classList.remove("is-detected");
      hint.textContent = "图片、PDF 与视频可直接预览；工程文件会保留下载";
      return;
    }

    const label = formatLabelForExtension(ext);
    detected.textContent = label;
    detected.classList.add("is-detected");
    if (options.existing) {
      hint.textContent = `当前文件格式为 ${label}；不选择新源文件时会完整保留`;
    } else if (["psd", "indd"].includes(ext)) {
      hint.textContent = "已保留工程文件，建议再上传一张导出预览图";
    } else if (ext === "docx") {
      hint.textContent = "已保留 Word 原稿，访客端可下载源文件";
    } else if (ext === "pdf") {
      hint.textContent = "PDF 会直接在作品详情中嵌入阅读";
    } else if (videoExtensions.has(ext)) {
      hint.textContent = "视频会直接在作品详情中播放；建议上传封面图作为播放前画面";
    } else {
      hint.textContent = "图片会直接作为封面与站内预览";
    }
  }

  function revokeObjectUrl(kind) {
    if (state.objectUrls[kind]) {
      URL.revokeObjectURL(state.objectUrls[kind]);
      state.objectUrls[kind] = null;
    }
  }

  function validateFile(kind, file) {
    const ext = extensionOf(file.name);
    const allowed =
      kind === "source"
        ? sourceExtensions
        : kind === "cover"
          ? coverExtensions
          : previewExtensions;

    if (!allowed.includes(ext)) {
      const extensionList = allowed.map((item) => `.${item}`).join("、");
      showToast(`不支持该文件格式，请选择 ${extensionList}`);
      return false;
    }

    const maxBytes = state.config.maxUploadMb * 1024 * 1024;
    if (file.size > maxBytes) {
      showToast(`文件超过 ${state.config.maxUploadMb} MB 上限，请压缩后再上传`);
      return false;
    }
    return true;
  }

  function assignFile(kind, file) {
    if (!file || !validateFile(kind, file)) return false;
    const ext = extensionOf(file.name);
    state.files[kind] = file;

    if (kind === "source") {
      const drop = $("#sourceDrop");
      drop.classList.remove("is-invalid");
      drop.classList.add("has-file");
      $("#sourceFilePill").hidden = false;
      $("#sourceFileType").textContent = ext === "jpeg" ? "JPG" : ext.toUpperCase();
      $("#sourceFileName").textContent = file.name;
      $("#sourceFileName").title = file.name;
      $("#sourceFileSize").textContent = formatBytes(file.size);
      $("#sourceDropTitle").textContent = state.editingId
        ? "已选择新源文件，点击可以更换"
        : "源文件已选好，点击可以更换";
      $("#sourceDropText").textContent = state.editingId
        ? "将替换当前源文件；只有点击“保存修改”后才会生效。"
        : "文件尚未上传，填写作品信息后点击“保存并发布作品”。";
      updateDetectedFormat(ext);

      const titleInput = $("#workTitle");
      if (!titleInput.value.trim()) {
        const baseName = file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim();
        if (baseName) titleInput.value = baseName;
      }
      if (!$("#workYear").value.trim()) {
        $("#workYear").value = String(new Date().getFullYear());
      }

      if (!state.editingId) {
        if (["psd", "indd", "png", "jpg", "jpeg"].includes(ext)) {
          $("#workCategory").value = "visual";
        } else if (ext === "pdf") {
          $("#workCategory").value = "document";
        } else if (ext === "docx") {
          $("#workCategory").value = "writing";
        } else if (videoExtensions.has(ext)) {
          $("#workCategory").value = "video";
        }
      }
    } else {
      const isCover = kind === "cover";
      const drop = $(isCover ? "#coverDrop" : "#previewDrop");
      const thumb = $(isCover ? "#coverThumb" : "#previewThumb");
      const title = $(isCover ? "#coverDropTitle" : "#previewDropTitle");
      const description = $(isCover ? "#coverDropText" : "#previewDropText");

      drop.classList.add("has-file");
      title.textContent = file.name;
      title.title = file.name;
      description.textContent = `${formatLabelForExtension(ext)} · ${formatBytes(file.size)} · 点击更换`;

      revokeObjectUrl(kind);
      if (imageExtensions.has(ext)) {
        state.objectUrls[kind] = URL.createObjectURL(file);
        thumb.src = state.objectUrls[kind];
        thumb.hidden = false;
      } else {
        thumb.hidden = true;
        thumb.removeAttribute("src");
      }
    }
    return true;
  }

  function bindDropzone(kind) {
    const ids = {
      source: { drop: "#sourceDrop", input: "#sourceFile" },
      cover: { drop: "#coverDrop", input: "#coverFile" },
      preview: { drop: "#previewDrop", input: "#previewFile" },
    };
    const drop = $(ids[kind].drop);
    const input = $(ids[kind].input);

    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) assignFile(kind, file);
      input.value = "";
    });

    let dragDepth = 0;
    drop.addEventListener("dragenter", (event) => {
      event.preventDefault();
      dragDepth += 1;
      drop.classList.add("is-dragging");
    });
    drop.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    drop.addEventListener("dragleave", (event) => {
      event.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) drop.classList.remove("is-dragging");
    });
    drop.addEventListener("drop", (event) => {
      event.preventDefault();
      dragDepth = 0;
      drop.classList.remove("is-dragging");
      const file = event.dataTransfer?.files?.[0];
      if (file) assignFile(kind, file);
    });
  }

  async function uploadFile(file, purpose) {
    const query = new URLSearchParams({
      filename: file.name,
      purpose,
    });
    return api(`/api/upload?${query.toString()}`, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
      },
      body: file,
    });
  }

  function setWorkBusy(busy) {
    state.busy = busy;
    const button = $("#submitWork");
    const text = $("#submitWorkText");
    button.disabled = busy;
    button.classList.toggle("is-loading", busy);
    text.textContent = busy
      ? "正在保存…"
      : state.editingId
        ? "保存修改"
        : "保存并发布作品";
    $("#resetWork").disabled = busy;
  }

  function setWorkFormMode(work) {
    const editing = Boolean(work);
    $("#workFormKicker").textContent = editing ? "EDIT WORK" : "NEW WORK";
    $("#workFormHeading").textContent = editing ? "修改作品" : "添加一件新作品";
    $("#workFormDescription").innerHTML = editing
      ? "修改已保存的作品信息。只有重新选择的文件才会替换原文件，未选择的文件会完整保留。"
      : '带 <b>*</b> 的为必填项。上传后立即显示在作品集主页。';
    $("#editingBanner").hidden = !editing;
    $("#editingWorkName").textContent = editing ? `《${work.title}》` : "";
    $("#sourceRequiredMark").hidden = editing;
    $("#sourceFieldLabelText").textContent = editing ? "作品源文件（可选替换）" : "作品源文件";
    $("#submitWorkText").textContent = editing ? "保存修改" : "保存并发布作品";
    $("#resetWorkText").textContent = editing ? "取消修改" : "清空表单";
    $("#tabWork").textContent = editing ? "编辑作品" : "添加 / 编辑作品";
    $(".editor-panel").classList.toggle("is-editing", editing);
  }

  function startEditing(workId) {
    if (state.busy) return;
    const work = (state.data.works || []).find((item) => item.id === workId);
    if (!work) {
      showToast("没有找到要编辑的作品");
      return;
    }

    resetWorkForm();
    state.editingId = work.id;
    state.editingWork = work;
    setWorkFormMode(work);
    switchStudioTab("work");

    $("#workTitle").value = work.title || "";
    $("#workCategory").value = ["writing", "visual", "document", "video"].includes(work.category)
      ? work.category
      : "writing";
    $("#workYear").value = work.year || String(new Date().getFullYear());
    $("#workRole").value = work.role || "";
    $("#workSubtitle").value = work.subtitle || "";
    $("#workDescription").value = work.description || "";
    $("#workExcerpt").value = work.excerpt || "";
    $("#workTags").value = Array.isArray(work.tags) ? work.tags.join("，") : "";
    $("#workFeatured").checked = Boolean(work.featured);

    const ext = String(work.format || "file").toLowerCase();
    const sourceDrop = $("#sourceDrop");
    sourceDrop.classList.add("has-file");
    $("#sourceFilePill").hidden = false;
    $("#sourceFileType").textContent = ext === "jpeg" ? "JPG" : ext.toUpperCase();
    $("#sourceFileName").textContent =
      work.filename || `现有${formatLabelForExtension(ext)}文件`;
    $("#sourceFileName").title = $("#sourceFileName").textContent;
    $("#sourceFileSize").textContent =
      work.sourceSize || (work.sourceUrl ? "当前文件" : "示例");
    $("#sourceDropTitle").textContent = work.sourceUrl
      ? "当前源文件 · 点击或拖入新文件可替换"
      : "示例作品没有源文件 · 可上传真实文件替换";
    $("#sourceDropText").textContent = "不选择新文件时会完整保留当前源文件。";
    updateDetectedFormat(ext, { existing: true });

    const existingCover = safeUrl(work.cover);
    const coverDrop = $("#coverDrop");
    const coverThumb = $("#coverThumb");
    if (existingCover) {
      coverDrop.classList.add("has-file");
      $("#coverDropTitle").textContent = "当前封面 · 点击更换";
      $("#coverDropTitle").title = existingCover;
      $("#coverDropText").textContent = work.demo
        ? "示例封面 · 未更换时保留"
        : "已有封面 · 未更换时保留";
      coverThumb.src = existingCover;
      coverThumb.hidden = false;
    } else {
      coverDrop.classList.remove("has-file");
      $("#coverDropTitle").textContent = "上传封面图";
      $("#coverDropTitle").removeAttribute("title");
      $("#coverDropText").textContent = "当前使用自动生成封面 · 可上传替换";
      coverThumb.hidden = true;
      coverThumb.removeAttribute("src");
    }

    const existingPreview = safeUrl(work.previewUrl);
    const previewDrop = $("#previewDrop");
    const previewThumb = $("#previewThumb");
    if (existingPreview) {
      const previewExt = extensionOf(existingPreview);
      previewDrop.classList.add("has-file");
      $("#previewDropTitle").textContent = "当前预览 · 点击更换";
      $("#previewDropTitle").title = existingPreview;
      $("#previewDropText").textContent = previewExt === "pdf"
        ? "已有 PDF 预览 · 未更换时保留"
        : "已有预览图 · 未更换时保留";
      if (imageExtensions.has(previewExt)) {
        previewThumb.src = existingPreview;
        previewThumb.hidden = false;
      } else {
        previewThumb.hidden = true;
        previewThumb.removeAttribute("src");
      }
    } else {
      previewDrop.classList.remove("has-file");
      $("#previewDropTitle").textContent = "上传预览图 / PDF";
      $("#previewDropTitle").removeAttribute("title");
      $("#previewDropText").textContent = "当前没有单独预览文件 · 可上传添加";
      previewThumb.hidden = true;
      previewThumb.removeAttribute("src");
    }

    setFormStatus($("#workFormStatus"), `正在修改《${work.title}》，当前文件会保留到你主动替换。`);
    renderLibrary();
    window.requestAnimationFrame(() => {
      growTextarea($("#workDescription"));
      growTextarea($("#workExcerpt"));
      $(".editor-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function resetWorkForm() {
    $("#workForm").reset();
    state.editingId = null;
    state.editingWork = null;
    Object.keys(state.files).forEach((kind) => {
      state.files[kind] = null;
    });
    revokeObjectUrl("cover");
    revokeObjectUrl("preview");

    $("#sourceDrop").classList.remove("has-file", "is-invalid", "is-dragging");
    $("#sourceFilePill").hidden = true;
    $("#sourceFileName").textContent = "";
    $("#sourceFileName").removeAttribute("title");
    $("#sourceFileType").textContent = "FILE";
    $("#sourceFileSize").textContent = "";
    $("#sourceDropTitle").textContent = "点击选择，或把源文件拖到这里";
    $("#sourceDropText").textContent = `支持 11 种格式 · 单文件最大 ${state.config.maxUploadMb} MB · 文件只保存在你的设备`;

    $("#coverDrop").classList.remove("has-file", "is-dragging");
    $("#coverDropTitle").textContent = "上传封面图";
    $("#coverDropTitle").removeAttribute("title");
    $("#coverDropText").textContent = "可选 · PNG / JPG / JPEG";
    $("#coverThumb").hidden = true;
    $("#coverThumb").removeAttribute("src");

    $("#previewDrop").classList.remove("has-file", "is-dragging");
    $("#previewDropTitle").textContent = "上传预览图 / PDF";
    $("#previewDropTitle").removeAttribute("title");
    $("#previewDropText").textContent = "可选 · PSD、INDD、DOCX 建议上传导出图";
    $("#previewThumb").hidden = true;
    $("#previewThumb").removeAttribute("src");

    $$(".field input, .field textarea", $("#workForm")).forEach((field) => {
      field.classList.remove("is-invalid");
    });
    $("#workYear").value = String(new Date().getFullYear());
    setWorkFormMode(null);
    updateDetectedFormat("");
    setFormStatus($("#workFormStatus"), "");
    window.requestAnimationFrame(() => {
      growTextarea($("#workDescription"));
      growTextarea($("#workExcerpt"));
    });
    if (state.data && Array.isArray(state.data.works)) renderLibrary();
  }

  function growTextarea(field) {
    if (!(field instanceof HTMLTextAreaElement) || field.offsetParent === null) return;
    field.style.height = "auto";
    field.style.height = `${Math.max(field.scrollHeight, 92)}px`;
  }

  function growVisibleTextareas() {
    $$("#workForm textarea, #siteForm textarea").forEach((field) => growTextarea(field));
  }

  function setInvalid(element) {
    element.classList.add("is-invalid");
    element.addEventListener(
      "input",
      () => {
        element.classList.remove("is-invalid");
      },
      { once: true },
    );
  }

  function buildWorkPayload(sourceUpload, coverUpload, previewUpload) {
    const existing = state.editingId
      ? (state.data.works || []).find((work) => work.id === state.editingId) || null
      : null;
    const isEditing = Boolean(existing);
    const sourceFile = state.files.source;
    const ext = sourceFile
      ? extensionOf(sourceFile.name)
      : String(existing?.format || "pdf").toLowerCase();
    const title = $("#workTitle").value.trim();
    const tags = $("#workTags")
      .value.split(/[，,\n]/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .filter((tag, index, array) => array.indexOf(tag) === index)
      .slice(0, 8);

    const existingCover = existing ? safeUrl(existing.cover) : null;
    const coverWasSource =
      isEditing && Boolean(existing?.cover) && existing?.cover === existing?.sourceUrl;
    let coverUrl = coverUpload?.url || existingCover;
    if (sourceUpload) {
      if (imageExtensions.has(ext)) {
        if (!isEditing || coverWasSource || (!existingCover && !coverUpload)) {
          coverUrl = sourceUpload.url;
        }
      } else if (coverWasSource && !coverUpload) {
        coverUrl = null;
      }
    }

    if (
      sourceUpload &&
      videoExtensions.has(ext) &&
      !coverUpload &&
      previewUpload?.url &&
      imageExtensions.has(extensionOf(previewUpload.url))
    ) {
      coverUrl = previewUpload.url;
      previewUpload = null;
    }

    const existingPreview = existing ? safeUrl(existing.previewUrl) : null;
    const previewWasSource =
      isEditing &&
      Boolean(existing?.previewUrl) &&
      existing?.previewUrl === existing?.sourceUrl;
    let previewUrl = previewWasSource ? null : existingPreview;
    let previewType = previewWasSource ? null : existing?.previewType || null;
    if (previewUpload?.url) {
      previewUrl = previewUpload.url;
      previewType = extensionOf(previewUrl) === "pdf" ? "pdf" : "image";
    }

    return {
      title,
      subtitle: $("#workSubtitle").value.trim(),
      category: $("#workCategory").value,
      format: ext,
      formatLabel: formatLabelForExtension(ext),
      year: $("#workYear").value.trim() || String(new Date().getFullYear()),
      role: $("#workRole").value.trim(),
      description: $("#workDescription").value.trim(),
      excerpt: $("#workExcerpt").value.trim(),
      tags,
      cover: coverUrl,
      coverAlt: `${title} 作品封面`,
      featured: $("#workFeatured").checked,
      date: existing?.date || new Date().toISOString().slice(0, 10),
      filename:
        sourceUpload?.filename ||
        existing?.filename ||
        `${title}.${ext}`,
      sourceSize: sourceUpload
        ? formatBytes(sourceUpload.size)
        : existing?.sourceSize || "",
      sourceUrl: sourceUpload?.url || existing?.sourceUrl || null,
      previewUrl,
      previewType,
      demo: sourceUpload ? false : Boolean(existing?.demo),
    };
  }

  async function handleWorkSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    const status = $("#workFormStatus");
    const titleInput = $("#workTitle");
    const editingId = state.editingId;
    const isEditing = Boolean(editingId);

    if (!state.files.source && !isEditing) {
      $("#sourceDrop").classList.add("is-invalid");
      $("#sourceDrop").scrollIntoView({ behavior: "smooth", block: "center" });
      setFormStatus(status, "请先选择一个作品源文件。", "error");
      showToast("还需要选择作品源文件");
      return;
    }

    if (!titleInput.value.trim()) {
      setInvalid(titleInput);
      titleInput.focus();
      setFormStatus(status, "请填写作品标题。", "error");
      return;
    }

    if (!state.config.connected) {
      setFormStatus(status, "当前是只读预览，请运行 node server.js 后再保存。", "error");
      return;
    }

    setWorkBusy(true);
    const title = titleInput.value.trim();

    try {
      let sourceUpload = null;
      let coverUpload = null;
      let previewUpload = null;

      if (state.files.source) {
        setFormStatus(status, "正在上传源文件，请不要关闭页面…");
        sourceUpload = await uploadFile(state.files.source, "source");
      }
      if (state.files.cover) {
        setFormStatus(status, "正在上传封面图…");
        coverUpload = await uploadFile(state.files.cover, "cover");
      }
      if (state.files.preview) {
        setFormStatus(status, "正在上传预览文件…");
        previewUpload = await uploadFile(state.files.preview, "preview");
      }

      const payload = buildWorkPayload(sourceUpload, coverUpload, previewUpload);
      if (isEditing) {
        setFormStatus(status, "正在保存修改…");
        await api(`/api/works/${encodeURIComponent(editingId)}`, {
          method: "PUT",
          json: payload,
        });
      } else {
        setFormStatus(status, "正在生成作品卡片并发布…");
        await api("/api/works", { method: "POST", json: payload });
      }

      state.data = await loadPortfolioData();
      renderLibrary();
      resetWorkForm();
      setFormStatus(
        status,
        isEditing
          ? `《${title}》已更新，并同步到作品集主页。`
          : `《${title}》已保存，并发布到作品集主页。`,
        "success",
      );
      showToast(isEditing ? `《${title}》已更新` : `《${title}》已发布`);
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        handleAuthFailure();
      }
      setFormStatus(status, error.message || "保存失败，请稍后再试。", "error");
      showToast(error.message || "保存失败");
    } finally {
      setWorkBusy(false);
    }
  }

  function renderLibrary() {
    const list = $("#studioWorkList");
    const works = state.data.works || [];
    $("#studioWorkCount").textContent = String(works.length);

    if (!works.length) {
      list.innerHTML = '<p class="library-empty">还没有作品。上传第一件作品，它会出现在这里。</p>';
      return;
    }

    list.innerHTML = works
      .map((work, index, orderedWorks) => {
        const cover = safeUrl(work.cover);
        const category = ["writing", "visual", "document"].includes(work.category)
          ? work.category
          : "visual";
        const coverMarkup = cover
          ? `<div class="library-cover"><img src="${escapeHtml(cover)}" alt="" loading="lazy" /></div>`
          : `<div class="library-cover is-${category}"><span>${escapeHtml(work.format || "FILE")}</span></div>`;
        return `
          <article class="library-item${state.editingId === work.id ? " is-editing" : ""}">
            ${coverMarkup}
            <div class="library-info">
              <p class="library-title" title="${escapeHtml(work.title)}">${escapeHtml(work.title)}</p>
              <div class="library-meta">
                <span class="format-tag">${escapeHtml(work.formatLabel || String(work.format || "").toUpperCase())}</span>
                <span>${escapeHtml(categoryLabels[work.category] || "其他")}</span>
                <span class="dot"></span>
                <span>${escapeHtml(work.year || "未标年份")}</span>
                ${work.featured ? '<span class="featured-tag">精选</span>' : ""}
                ${work.demo ? "<span>示例</span>" : ""}
              </div>
            </div>
            <div class="library-actions">
              <a href="/?work=${encodeURIComponent(work.id)}" target="_blank" rel="noopener">打开</a>
              <button class="library-edit" type="button" data-edit-id="${escapeHtml(work.id)}">${state.editingId === work.id ? "编辑中" : "编辑"}</button>
              <button class="library-move" type="button" data-move-id="${escapeHtml(work.id)}" data-move-direction="-1" aria-label="上移《${escapeHtml(work.title)}》" ${index === 0 ? "disabled" : ""}>↑ 上移</button>
              <button class="library-move" type="button" data-move-id="${escapeHtml(work.id)}" data-move-direction="1" aria-label="下移《${escapeHtml(work.title)}》" ${index === orderedWorks.length - 1 ? "disabled" : ""}>↓ 下移</button>
              <button class="library-delete" type="button" data-delete-id="${escapeHtml(work.id)}" data-delete-title="${escapeHtml(work.title)}">删除</button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  async function moveWork(workId, direction) {
    if (state.busy || ![-1, 1].includes(direction)) return;
    const previousWorks = state.data.works || [];
    const works = [...previousWorks];
    const index = works.findIndex((work) => work.id === workId);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= works.length) return;

    [works[index], works[targetIndex]] = [works[targetIndex], works[index]];
    const title = works[targetIndex].title || "作品";
    state.busy = true;
    state.data.works = works;
    renderLibrary();

    try {
      const response = await api("/api/works/order", {
        method: "PUT",
        json: { ids: works.map((work) => work.id) },
      });
      if (response && Array.isArray(response.works)) {
        state.data.works = response.works;
      }
      renderLibrary();
      showToast(direction < 0 ? `《${title}》已上移` : `《${title}》已下移`);
      window.requestAnimationFrame(() => {
        const moved = document.querySelector(
          `[data-move-id="${workId}"][data-move-direction="${direction}"]`,
        );
        if (moved && !moved.disabled) {
          moved.focus({ preventScroll: true });
          return;
        }
        const opposite = document.querySelector(
          `[data-move-id="${workId}"][data-move-direction="${-direction}"]`,
        );
        if (opposite && !opposite.disabled) opposite.focus({ preventScroll: true });
      });
    } catch (error) {
      state.data.works = previousWorks;
      renderLibrary();
      if (error.status === 401 || error.status === 403) handleAuthFailure();
      showToast(error.message || "调整顺序失败");
    } finally {
      state.busy = false;
    }
  }

  async function handleLibraryClick(event) {
    const editButton = event.target.closest("[data-edit-id]");
    if (editButton && !editButton.disabled) {
      startEditing(editButton.dataset.editId);
      return;
    }

    const moveButton = event.target.closest("[data-move-id]");
    if (moveButton && !moveButton.disabled) {
      moveWork(moveButton.dataset.moveId, Number(moveButton.dataset.moveDirection));
      return;
    }

    const button = event.target.closest("[data-delete-id]");
    if (!button || button.disabled) return;
    const id = button.dataset.deleteId;
    const title = button.dataset.deleteTitle || "这件作品";
    const confirmed = window.confirm(
      `确定删除《${title}》吗？\n\n作品会从主页移除，已上传的文件会移入本地归档目录，之后仍可由管理员恢复。`,
    );
    if (!confirmed) return;

    button.disabled = true;
    button.textContent = "…";
    try {
      await api(`/api/works/${encodeURIComponent(id)}`, { method: "DELETE" });
      const wasEditing = state.editingId === id;
      state.data = await loadPortfolioData();
      if (wasEditing) resetWorkForm();
      else renderLibrary();
      showToast(`《${title}》已从作品集移除`);
    } catch (error) {
      if (error.status === 401 || error.status === 403) handleAuthFailure();
      button.disabled = false;
      button.textContent = "删除";
      showToast(error.message || "删除失败");
    }
  }

  function populateSiteForm() {
    const site = state.data.site || {};
    const about = Array.isArray(site.about) ? site.about : [];
    const heroSelect = $("#siteHeroWork");
    const coverWorks = state.data.works.filter((work) => safeUrl(work.cover));
    heroSelect.innerHTML = coverWorks.length
      ? coverWorks
          .map(
            (work) =>
              `<option value="${escapeHtml(work.id)}">${escapeHtml(work.title || "未命名作品")}</option>`,
          )
          .join("")
      : '<option value="">暂无带封面的作品</option>';
    heroSelect.disabled = coverWorks.length === 0;
    if (coverWorks.some((work) => work.id === site.heroWorkId)) {
      heroSelect.value = site.heroWorkId;
    } else if (coverWorks.length) {
      heroSelect.value = coverWorks[0].id;
    }
    $("#siteBrand").value = site.brand || "MossField";
    $("#siteBrandEn").value = site.brandEn || "PORTFOLIO";
    $("#siteOwner").value = site.owner || "你的名字";
    $("#siteRole").value = site.role || "写作者 / 视觉设计";
    $("#siteEmail").value = site.email || "hello@example.com";
    $("#siteLocation").value = site.location || "";
    $("#siteTagline").value = site.tagline || "";
    $("#siteIntro").value = site.intro || "";
    $("#siteAboutTitle").value = site.aboutTitle || "";
    $("#siteAboutOne").value = about[0] || "";
    $("#siteAboutTwo").value = about[1] || "";
    $("#siteAvailability").value = site.availability || "";
    $$("input, textarea", $("#siteForm")).forEach((field) => field.classList.remove("is-invalid"));
    setFormStatus($("#siteFormStatus"), "");
    window.requestAnimationFrame(growVisibleTextareas);
  }

  function setSiteBusy(busy) {
    state.busy = busy;
    const button = $("#submitSite");
    const text = $("#submitSiteText");
    button.disabled = busy;
    button.classList.toggle("is-loading", busy);
    text.textContent = busy ? "正在保存…" : "保存站点资料";
  }

  async function handleSiteSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    const status = $("#siteFormStatus");
    const brand = $("#siteBrand");
    const owner = $("#siteOwner");
    const email = $("#siteEmail");
    let invalid = null;

    [brand, owner, email].forEach((field) => field.classList.remove("is-invalid"));
    if (!brand.value.trim()) {
      setInvalid(brand);
      invalid = invalid || brand;
    }
    if (!owner.value.trim()) {
      setInvalid(owner);
      invalid = invalid || owner;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
      setInvalid(email);
      invalid = invalid || email;
    }
    if (invalid) {
      invalid.focus();
      setFormStatus(status, "请检查必填项与邮箱格式。", "error");
      return;
    }
    if (!state.config.connected) {
      setFormStatus(status, "当前是只读预览，请运行 node server.js 后再保存。", "error");
      return;
    }

    const payload = {
      brand: brand.value.trim(),
      brandEn: $("#siteBrandEn").value.trim(),
      owner: owner.value.trim(),
      role: $("#siteRole").value.trim(),
      email: email.value.trim(),
      location: $("#siteLocation").value.trim(),
      tagline: $("#siteTagline").value.trim(),
      heroWorkId: $("#siteHeroWork").value,
      intro: $("#siteIntro").value.trim(),
      aboutTitle: $("#siteAboutTitle").value.trim(),
      about: [$("#siteAboutOne").value.trim(), $("#siteAboutTwo").value.trim()].filter(Boolean),
      availability: $("#siteAvailability").value.trim(),
    };

    setSiteBusy(true);
    try {
      setFormStatus(status, "正在保存站点资料…");
      const response = await api("/api/site", { method: "PUT", json: payload });
      state.data.site = response.site || payload;
      setFormStatus(status, "站点资料已保存，刷新主页即可看到更新。", "success");
      showToast("站点资料已更新");
    } catch (error) {
      if (error.status === 401 || error.status === 403) handleAuthFailure();
      setFormStatus(status, error.message || "保存失败，请稍后再试。", "error");
      showToast(error.message || "保存失败");
    } finally {
      setSiteBusy(false);
    }
  }

  function formatHistoryWhen(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso || "");
    const parts = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`;
  }

  function historyValueText(value, field) {
    if (Array.isArray(value)) {
      return value
        .map((item, index) => (field === "order" ? `${index + 1}. ${item}` : String(item)))
        .join(field === "order" ? "\n" : "、");
    }
    if (typeof value === "boolean") return value ? "是" : "否";
    if (value === null || value === undefined || value === "") return "（空）";
    return String(value);
  }

  function renderHistoryDetailPlaceholder(message = "选择一条文字存档，查看修改前后的文字与字段。") {
    const detail = $("#historyDetail");
    detail.innerHTML = `<div class="history-placeholder">${escapeHtml(message)}</div>`;
  }

  function renderHistoryList() {
    const list = $("#historyList");
    const revisions = Array.isArray(state.history) ? state.history : [];
    if (!revisions.length) {
      list.innerHTML = '<p class="library-empty">还没有文字存档。下一次保存后会自动生成。</p>';
      return;
    }

    list.innerHTML = revisions
      .map((revision) => {
        const fields = Array.isArray(revision.fields) ? revision.fields : [];
        const shownFields = fields
          .slice(0, 4)
          .map(
            (field) =>
              `<span>${escapeHtml(field.targetTitle)} · ${escapeHtml(field.label)}</span>`,
          )
          .join("");
        const moreFields =
          fields.length > 4 ? `<span class="history-more">+${fields.length - 4}</span>` : "";
        const fieldMarkup =
          fields.length > 0
            ? `<div class="history-fields">${shownFields}${moreFields}</div>`
            : '<div class="history-fields"><span>初始版本</span></div>';
        const actionClass = String(revision.action || "edit").replace(/[^a-z-]/g, "");
        const selected = state.selectedHistoryId === revision.id;
        return `
          <article class="history-item${selected ? " is-selected" : ""}${revision.isBaseline ? " is-baseline" : ""}">
            <div class="history-rail">
              <span class="history-dot" aria-hidden="true"></span>
              <time datetime="${escapeHtml(revision.createdAt)}">${escapeHtml(formatHistoryWhen(revision.createdAt))}</time>
            </div>
            <div class="history-item-main">
              <div class="history-item-top">
                <span class="history-action-badge action-${actionClass}">${escapeHtml(revision.actionLabel)}</span>
                <strong>${escapeHtml(revision.summary)}</strong>
              </div>
              ${fieldMarkup}
            </div>
            <button class="history-view" type="button" data-history-id="${escapeHtml(revision.id)}">查看变化</button>
          </article>
        `;
      })
      .join("");
  }

  function renderHistoryDetail(revision) {
    const detail = $("#historyDetail");
    const meta = revision.meta || {};
    const changes = Array.isArray(revision.changes) ? revision.changes : [];
    const isBaseline = Boolean(meta.isBaseline) || meta.action === "baseline";
    const actionClass = String(meta.action || "edit").replace(/[^a-z-]/g, "");
    const after = revision.after || { site: {}, works: [] };

    let changesMarkup = "";
    if (!changes.length && isBaseline) {
      const titles = Array.isArray(after.works)
        ? after.works.map((work, index) => `${index + 1}. ${work.title || "未命名作品"}`).join("\n")
        : "";
      changesMarkup = `
        <div class="history-baseline-summary">
          <p><strong>署名：</strong>${escapeHtml(after.site?.owner || "（空）")}</p>
          <p><strong>主标题：</strong>${escapeHtml(after.site?.tagline || "（空）")}</p>
          <div><strong>作品顺序：</strong><pre>${escapeHtml(titles)}</pre></div>
        </div>
      `;
    } else if (!changes.length) {
      changesMarkup = '<div class="history-baseline-summary"><p>这次操作没有产生文字字段变化。</p></div>';
    } else {
      changesMarkup = `
        <div class="history-changes">
          ${changes
            .map((change) => {
              const beforeText = historyValueText(change.before, change.field);
              const afterText = historyValueText(change.after, change.field);
              return `
                <article class="history-change">
                  <header class="history-change-head">
                    <span>${escapeHtml(change.targetTitle)}</span>
                    <strong>${escapeHtml(change.label)}</strong>
                  </header>
                  <div class="history-diff">
                    <div class="history-value before">
                      <small>修改前</small>
                      <div>${escapeHtml(beforeText).replaceAll("\n", "<br>")}</div>
                    </div>
                    <div class="history-value after">
                      <small>修改后</small>
                      <div>${escapeHtml(afterText).replaceAll("\n", "<br>")}</div>
                    </div>
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      `;
    }

    detail.innerHTML = `
      <div class="history-detail-head">
        <div>
          <div class="history-detail-meta">
            <span class="history-action-badge action-${actionClass}">${escapeHtml(meta.actionLabel || "文字存档")}</span>
            <time datetime="${escapeHtml(meta.createdAt || "")}">${escapeHtml(formatHistoryWhen(meta.createdAt))}</time>
          </div>
          <h3>${escapeHtml(meta.summary || "文字修改")}</h3>
          ${meta.note ? `<p>${escapeHtml(meta.note)}</p>` : ""}
        </div>
      </div>
      ${changesMarkup}
      <div class="history-detail-actions">
        <button
          class="btn btn-secondary btn-small"
          type="button"
          data-history-restore="${escapeHtml(meta.id || "")}"
          data-restore-side="before"
          ${isBaseline ? "hidden" : ""}
        >恢复文字至修改前</button>
        <button
          class="btn btn-primary btn-small"
          type="button"
          data-history-restore="${escapeHtml(meta.id || "")}"
          data-restore-side="after"
        >${isBaseline ? "恢复文字至初始存档" : "恢复文字至修改后"}</button>
      </div>
    `;
  }

  async function openHistoryRevision(historyId, options = {}) {
    let revision = state.historyCache.get(historyId);
    try {
      if (!revision) {
        revision = await api(`/api/history/${encodeURIComponent(historyId)}`);
        state.historyCache.set(historyId, revision);
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) handleAuthFailure();
      showToast(error.message || "无法读取文字存档");
      return;
    }
    state.selectedHistoryId = historyId;
    renderHistoryList();
    renderHistoryDetail(revision);
    if (options.scroll !== false) {
      $("#historyDetail").scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  async function loadHistory() {
    if (!state.config.connected) {
      $("#historyList").innerHTML =
        '<p class="library-empty">当前是只读预览，启动本地服务后才能读取文字存档。</p>';
      renderHistoryDetailPlaceholder("连接到本地服务后可查看文字修改记录。");
      return;
    }

    $("#historyList").innerHTML = '<p class="library-loading">正在读取文字存档…</p>';
    try {
      const response = await api("/api/history");
      state.history = Array.isArray(response.revisions) ? response.revisions : [];
      state.historyCache.clear();
      renderHistoryList();
      if (
        state.selectedHistoryId &&
        state.history.some((revision) => revision.id === state.selectedHistoryId)
      ) {
        await openHistoryRevision(state.selectedHistoryId, { scroll: false });
      } else {
        state.selectedHistoryId = null;
        renderHistoryDetailPlaceholder();
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) handleAuthFailure();
      $("#historyList").innerHTML =
        '<p class="library-empty">文字存档读取失败，请确认本地服务正在运行。</p>';
      renderHistoryDetailPlaceholder(error.message || "文字存档读取失败。");
    }
  }

  async function restoreHistoryRevision(historyId, side) {
    if (state.busy || !["before", "after"].includes(side)) return;
    let revision = state.historyCache.get(historyId);
    try {
      if (!revision) {
        revision = await api(`/api/history/${encodeURIComponent(historyId)}`);
        state.historyCache.set(historyId, revision);
      }
    } catch (error) {
      showToast(error.message || "无法读取文字存档");
      return;
    }

    const sideLabel = side === "before" ? "修改前" : "修改后";
    const confirmed = window.confirm(
      `确定把站点和作品的文字恢复到 ${formatHistoryWhen(revision.meta.createdAt)} 的“${sideLabel}”吗？\n\n只会恢复文字、标签和作品顺序。现有封面、PDF、PSD、INDD、DOCX 等文件不会被替换或删除。\n\n恢复前的当前文字会自动保存为一份新存档。`,
    );
    if (!confirmed) return;

    state.busy = true;
    try {
      const response = await api(
        `/api/history/${encodeURIComponent(historyId)}/restore`,
        { method: "POST", json: { side } },
      );
      state.data = await loadPortfolioData();
      populateSiteForm();
      if (state.editingId) resetWorkForm();
      else renderLibrary();

      if (!response.restored) {
        showToast(response.message || "当前文字已经与所选版本一致");
      } else {
        const skipped = Array.isArray(response.skippedWorks) ? response.skippedWorks.length : 0;
        showToast(
          skipped > 0
            ? `已恢复 ${response.restoredWorks} 件作品的文字；${skipped} 件已删除作品无法恢复`
            : `已恢复 ${response.restoredWorks} 件作品的文字与作品顺序`,
        );
      }

      state.selectedHistoryId = response.history?.id || state.selectedHistoryId;
      state.historyCache.clear();
      await loadHistory();
    } catch (error) {
      if (error.status === 401 || error.status === 403) handleAuthFailure();
      showToast(error.message || "恢复文字版本失败");
    } finally {
      state.busy = false;
    }
  }

  function handleHistoryListClick(event) {
    const button = event.target.closest("[data-history-id]");
    if (!button || button.disabled) return;
    openHistoryRevision(button.dataset.historyId);
  }

  function handleHistoryDetailClick(event) {
    const button = event.target.closest("[data-history-restore]");
    if (!button || button.disabled) return;
    restoreHistoryRevision(button.dataset.historyRestore, button.dataset.restoreSide);
  }

  function switchStudioTab(name) {
    $$("[data-studio-tab]").forEach((button) => {
      const active = button.dataset.studioTab === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("#workPanel").hidden = name !== "work";
    $("#sitePanel").hidden = name !== "site";
    $("#historyPanel").hidden = name !== "history";
    if (name === "history") loadHistory();
    window.requestAnimationFrame(growVisibleTextareas);
  }

  function handleAuthFailure() {
    state.token = "";
    storageRemove(tokenKey);
    storageRemove(`${tokenKey}-verified`);
    updateConnectionUI();
    if (state.config.connected) {
      $("#studioAuth").hidden = false;
      $("#adminToken").focus();
    }
  }

  async function verifyToken(options = {}) {
    try {
      await api("/api/auth/verify", { method: "POST", json: {} });
      storageSet(tokenKey, state.token);
      storageSet(`${tokenKey}-verified`, "1");
      $("#studioAuth").hidden = true;
      updateConnectionUI();
      if (!options.silent) showToast("管理口令已验证");
      return true;
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        state.token = "";
        storageRemove(tokenKey);
        storageRemove(`${tokenKey}-verified`);
        $("#studioAuth").hidden = false;
        updateConnectionUI();
        if (!options.silent) showToast("管理口令不正确");
      } else if (!options.silent) {
        showToast(error.message || "验证失败");
      }
      return false;
    }
  }

  async function handleTokenSubmit(event) {
    event.preventDefault();
    const input = $("#adminToken");
    const value = input.value.trim();
    if (!value) {
      input.focus();
      showToast("请输入管理口令");
      return;
    }
    state.token = value;
    const valid = await verifyToken();
    if (valid) input.value = "";
  }

  function bindEvents() {
    bindDropzone("source");
    bindDropzone("cover");
    bindDropzone("preview");

    $("#workForm").addEventListener("submit", handleWorkSubmit);
    $("#resetWork").addEventListener("click", () => {
      if (state.busy) return;
      const wasEditing = Boolean(state.editingId);
      resetWorkForm();
      showToast(wasEditing ? "已取消修改，返回添加作品" : "表单已清空");
    });
    $("#exitEditing").addEventListener("click", () => {
      if (state.busy) return;
      resetWorkForm();
      showToast("已退出编辑，可继续添加新作品");
    });
    $("#siteForm").addEventListener("submit", handleSiteSubmit);
    $("#studioWorkList").addEventListener("click", handleLibraryClick);
    $("#historyList").addEventListener("click", handleHistoryListClick);
    $("#historyDetail").addEventListener("click", handleHistoryDetailClick);
    $("#historyRefresh").addEventListener("click", () => loadHistory());
    $("#tokenForm").addEventListener("submit", handleTokenSubmit);

    $$("[data-studio-tab]").forEach((button) => {
      button.addEventListener("click", () => switchStudioTab(button.dataset.studioTab));
    });

    $$(".field input, .field textarea").forEach((field) => {
      field.addEventListener("input", () => {
        field.classList.remove("is-invalid");
        if (field instanceof HTMLTextAreaElement) growTextarea(field);
      });
    });
  }

  async function init() {
    bindEvents();
    setWorkFormMode(null);
    $("#workYear").value = String(new Date().getFullYear());
    state.token = storageGet(tokenKey) || "";

    await loadConfig();
    updateConnectionUI();

    try {
      state.data = await loadPortfolioData();
      populateSiteForm();
      renderLibrary();
    } catch (error) {
      $("#studioWorkList").innerHTML =
        '<p class="library-empty">作品数据读取失败。请确认通过 node server.js 打开，或在静态服务器中提供 data/works.json。</p>';
      showToast(error.message || "作品数据读取失败");
    }

    if (state.config.connected && state.config.requiresToken) {
      const previouslyVerified = storageGet(`${tokenKey}-verified`) === "1";
      if (state.token && previouslyVerified) {
        const valid = await verifyToken({ silent: true });
        if (!valid) $("#studioAuth").hidden = false;
      } else {
        $("#studioAuth").hidden = false;
      }
    } else {
      $("#studioAuth").hidden = true;
    }
  }

  init();
})();
