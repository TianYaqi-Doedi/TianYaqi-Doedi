(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const categoryMeta = {
    writing: { label: "小说与文字", short: "文字" },
    visual: { label: "图像设计", short: "图像" },
    document: { label: "文档与版式", short: "文档" },
    video: { label: "视频剪辑", short: "视频" },
  };

  const imageExtensions = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
  const videoExtensions = new Set(["mp4", "mov", "webm", "m4v"]);
  const defaultTagline = "把故事，安放在一页之间。";

  const state = {
    data: null,
    works: [],
    activeFilter: "all",
    query: "",
    activeWorkId: null,
    lastFocused: null,
    lightboxOpen: false,
    lastLightboxFocus: null,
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

  function fileExtension(value) {
    const clean = String(value || "").split(/[?#]/)[0];
    const last = clean.split("/").pop() || "";
    const parts = last.split(".");
    return parts.length > 1 ? parts.pop().toLowerCase() : "";
  }

  function formatLabel(work) {
    return work.formatLabel || String(work.format || "FILE").toUpperCase();
  }

  function categoryLabel(work) {
    return categoryMeta[work.category]?.label || "其他作品";
  }

  function categoryShort(work) {
    return categoryMeta[work.category]?.short || "作品";
  }

  function showToast(message) {
    const toast = $("#toast");
    if (!toast) return;
    window.clearTimeout(state.toastTimer);
    toast.textContent = message;
    toast.classList.add("is-visible");
    state.toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2400);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the selection-based fallback.
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    textarea.remove();
    return copied;
  }

  async function loadPortfolio() {
    const sources = ["/api/works", "data/works.json"];
    let lastError = null;

    for (const source of sources) {
      try {
        const response = await fetch(source, { cache: "no-store" });
        if (!response.ok) continue;
        const data = await response.json();
        if (data && Array.isArray(data.works)) return data;
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || new Error("无法加载作品数据");
  }

  function renderTagline(tagline) {
    const title = $("#heroTitle");
    if (!title) return;
    const value = String(tagline || defaultTagline).trim();
    if (value === defaultTagline) {
      title.innerHTML =
        '<span class="hero-title-lead">把故事，</span>' +
        '<span class="hero-title-accent">安放在</span>' +
        '<span class="hero-title-end">一页之间。</span>';
      return;
    }

    const parts = value.split(/[，,]/).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1) {
      const first = parts.shift();
      title.innerHTML =
        `<span class="hero-title-lead">${escapeHtml(first)}，</span>` +
        `<span class="hero-title-accent">${escapeHtml(parts.join("，"))}</span>`;
    } else {
      title.innerHTML = `<span class="hero-title-lead">${escapeHtml(value)}</span>`;
    }
  }

  function applySite(site = {}) {
    const brand = site.brand || "蓝笺";
    const brandEn = site.brandEn || "BLUE FOLIO";
    const email = site.email || "hello@example.com";
    const owner = site.owner || "你的名字";
    const role = site.role || "写作者 / 视觉设计";

    document.title = `${brand} · 作品集`;
    const description = $('meta[name="description"]');
    if (description) {
      description.setAttribute(
        "content",
        `${brand}作品集：${site.intro || "收录小说、随笔、视觉设计、图像与 PDF 文档。"}`,
      );
    }
    const ogTitle = $('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute("content", `${brand} · 作品集`);

    $("#brandName").textContent = brand;
    $("#brandEn").textContent = brandEn;
    $("#footerBrand").textContent = brand;
    $("#footerYear").textContent = String(new Date().getFullYear());
    $("#heroRole").textContent = role;
    renderTagline(site.tagline);
    $("#heroIntro").textContent = site.intro || "";
    $("#heroLocation").textContent = site.location || "中国";
    $("#statWorkCount").textContent = String(state.works.length).padStart(2, "0");

    $("#aboutTitle").textContent = site.aboutTitle || "文字给我秩序，图像给我自由。";
    const paragraphs = Array.isArray(site.about) && site.about.length
      ? site.about
      : ["这里记录我的文字、图像与版式作品。"];
    $("#aboutBody").innerHTML = paragraphs
      .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
      .join("");
    $("#aboutOwner").textContent = owner;
    $("#aboutRole").textContent = role;

    $("#contactAvailability").textContent = site.availability || "欢迎交流与合作";
    $("#contactEmail").href = `mailto:${email}`;
    $("#contactEmailText").textContent = email;
    $("#navEmail").href = `mailto:${email}`;
    $("#copyEmail").dataset.email = email;
  }

  function getVisibleWorks() {
    const query = state.query.trim().toLowerCase();
    return state.works.filter((work) => {
      if (state.activeFilter !== "all" && work.category !== state.activeFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        work.title,
        work.subtitle,
        work.description,
        work.excerpt,
        work.role,
        work.year,
        work.format,
        work.formatLabel,
        work.filename,
        categoryLabel(work),
        ...(Array.isArray(work.tags) ? work.tags : []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  function renderGeneratedCover(work, extraClass = "") {
    const category = ["writing", "visual", "document", "video"].includes(work.category)
      ? work.category
      : "writing";
    return `
      <div class="generated-cover generated-cover--${category} ${extraClass}">
        <span class="generated-mark">${escapeHtml((state.data?.site?.brand || "蓝笺"))}</span>
        <span class="generated-kicker">${escapeHtml((state.data?.site?.brandEn || "BLUE FOLIO"))} · ${escapeHtml(work.year || "")}</span>
        <span class="generated-format">${escapeHtml(work.format || "FILE")}</span>
        <span class="generated-title">${escapeHtml(work.title || "未命名作品")}</span>
      </div>
    `;
  }

  function renderCoverContent(work) {
    const cover = safeUrl(work.cover);
    if (cover) {
      return `<img src="${escapeHtml(cover)}" alt="${escapeHtml(work.coverAlt || `${work.title} 封面`)}" loading="lazy" decoding="async" />`;
    }
    return renderGeneratedCover(work);
  }

  function renderWorkCard(work) {
    const isWide =
      Boolean(work.featured) &&
      !state.query.trim() &&
      (state.activeFilter === "all" || state.activeFilter === "writing");
    const tags = Array.isArray(work.tags) ? work.tags.slice(0, isWide ? 4 : 3) : [];
    const fileNote = work.demo
      ? "示例作品"
      : `${work.sourceSize ? `${work.sourceSize} · ` : ""}${formatLabel(work)}`;

    return `
      <article
        class="work-card${isWide ? " is-featured" : ""}"
        data-work-id="${escapeHtml(work.id)}"
        tabindex="0"
        role="button"
        aria-label="查看作品《${escapeHtml(work.title)}》"
      >
        <div class="work-cover">
          ${renderCoverContent(work)}
          <div class="work-badges">
            <span class="badge">${escapeHtml(categoryShort(work))}</span>
            <span class="badge badge-format">${escapeHtml(formatLabel(work))}</span>
          </div>
        </div>
        <div class="work-info">
          <div class="work-eyebrow">
            <span>${escapeHtml(categoryLabel(work))}</span>
            <span>${escapeHtml(work.year || "")}</span>
          </div>
          <h3 class="work-title">${escapeHtml(work.title)}</h3>
          <p class="work-subtitle">${escapeHtml(work.subtitle || work.role || "")}</p>
          <p class="work-summary">${escapeHtml(work.description || work.excerpt || "")}</p>
          ${
            tags.length
              ? `<div class="work-tags">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>`
              : ""
          }
          <div class="work-card-footer">
            <span class="work-open-label">
              预览作品
              <span class="work-open-icon" aria-hidden="true">
                <svg viewBox="0 0 20 20" fill="none">
                  <path d="M5 10h10m-4-4 4 4-4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
            </span>
            <span class="work-file-note">${escapeHtml(fileNote)}</span>
          </div>
        </div>
      </article>
    `;
  }

  function updateFilterCounts() {
    const counts = state.works.reduce(
      (acc, work) => {
        acc.all += 1;
        if (acc[work.category] !== undefined) acc[work.category] += 1;
        return acc;
      },
      { all: 0, writing: 0, visual: 0, document: 0, video: 0 },
    );
    $("#filterCountAll").textContent = String(counts.all);
    $("#filterCountWriting").textContent = String(counts.writing);
    $("#filterCountVisual").textContent = String(counts.visual);
    $("#filterCountDocument").textContent = String(counts.document);
    $("#filterCountVideo").textContent = String(counts.video);
    $("#statWorkCount").textContent = String(counts.all).padStart(2, "0");
    $("#statCategoryCount").textContent = String(Object.keys(categoryMeta).length).padStart(2, "0");
  }

  function renderWorks() {
    const visible = getVisibleWorks();
    const grid = $("#worksGrid");
    const empty = $("#worksEmpty");
    const resultText = $("#worksResultText");
    const hasFilter = state.activeFilter !== "all" || Boolean(state.query.trim());

    grid.innerHTML = visible.map(renderWorkCard).join("");
    grid.hidden = visible.length === 0;
    empty.hidden = visible.length !== 0;
    $("#resetFilters").hidden = !hasFilter;

    if (visible.length === 0) {
      resultText.textContent = "当前条件下没有作品";
      return;
    }

    if (state.query.trim()) {
      resultText.textContent = `找到 ${visible.length} 件与“${state.query.trim()}”相关的作品`;
    } else if (state.activeFilter !== "all") {
      resultText.textContent = `“${categoryMeta[state.activeFilter].label}”分类下共有 ${visible.length} 件作品`;
    } else {
      resultText.textContent = `共 ${visible.length} 件作品 · 点击任意作品查看详情与文件`;
    }
  }

  function setFilter(filter) {
    state.activeFilter = filter;
    $$(".filter-pill").forEach((button) => {
      const active = button.dataset.filter === filter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    renderWorks();
  }

  function setQuery(value) {
    state.query = value;
    $("#searchInput").value = value;
    $("#searchClear").hidden = !value;
    renderWorks();
  }

  function resetFilters() {
    state.activeFilter = "all";
    state.query = "";
    $("#searchInput").value = "";
    $("#searchClear").hidden = true;
    $$(".filter-pill").forEach((button) => {
      const active = button.dataset.filter === "all";
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    renderWorks();
    $("#searchInput").blur();
  }

  function previewInfo(work) {
    const sourceUrl = safeUrl(work.sourceUrl);
    const format = String(work.format || "").toLowerCase();
    if (sourceUrl && videoExtensions.has(format)) {
      return {
        kind: "video",
        url: sourceUrl,
        poster: safeUrl(work.cover),
        isCustom: false,
      };
    }

    const previewUrl = safeUrl(work.previewUrl);
    if (previewUrl) {
      const ext = fileExtension(previewUrl);
      if (ext === "pdf") return { kind: "pdf", url: previewUrl, isCustom: true };
      if (imageExtensions.has(ext)) return { kind: "image", url: previewUrl, isCustom: true };
      if (videoExtensions.has(ext)) {
        return {
          kind: "video",
          url: previewUrl,
          poster: safeUrl(work.cover),
          isCustom: true,
        };
      }
    }

    if (sourceUrl && format === "pdf") return { kind: "pdf", url: sourceUrl, isCustom: false };
    if (sourceUrl && imageExtensions.has(format)) {
      return { kind: "image", url: sourceUrl, isCustom: false };
    }

    return { kind: "cover", url: safeUrl(work.cover), isCustom: false };
  }

  function renderZoomableImage(work, url, alt) {
    return `
      <button
        class="preview-zoom-trigger"
        type="button"
        aria-label="放大查看《${escapeHtml(work.title)}》预览图"
        title="点击放大查看"
      >
        <img
          class="modal-preview-image"
          src="${escapeHtml(url)}"
          alt="${escapeHtml(alt)}"
        />
      </button>
    `;
  }

  function renderPreview(work) {
    const preview = previewInfo(work);

    if (preview.kind === "video") {
      const posterAttr = preview.poster
        ? ` poster="${escapeHtml(preview.poster)}"`
        : "";
      return `
        <video
          class="modal-preview-video"
          src="${escapeHtml(preview.url)}"
          title="${escapeHtml(work.title)} 视频预览"${posterAttr}
          controls
          playsinline
          preload="metadata"
        >
          当前浏览器无法直接播放这个视频，请使用右侧按钮下载源文件。
        </video>
      `;
    }

    if (preview.kind === "pdf") {
      return `
        <iframe
          class="modal-preview-pdf"
          src="${escapeHtml(preview.url)}"
          title="${escapeHtml(work.title)} PDF 预览"
          loading="lazy"
        ></iframe>
      `;
    }

    if (preview.url) {
      return renderZoomableImage(
        work,
        preview.url,
        work.coverAlt || `${work.title} 作品预览`,
      );
    }

    return renderGeneratedCover(work);
  }

  function renderModal(work) {
    const preview = $("#modalPreview");
    const content = $("#modalContent");
    const sourceUrl = safeUrl(work.sourceUrl);
    const tags = Array.isArray(work.tags) ? work.tags : [];
    const isDemo = Boolean(work.demo) || !sourceUrl;
    const fileSizeLabel = work.sourceSize || (isDemo ? "待替换" : "原始文件");
    const sourceName = work.filename || `${work.title}.${work.format || "file"}`;
    const previewMeta = previewInfo(work);

    preview.classList.remove("has-tall-preview");
    preview.innerHTML = renderPreview(work);

    const zoomTrigger = $(".preview-zoom-trigger", preview);
    if (zoomTrigger && previewMeta.url) {
      zoomTrigger.addEventListener("click", () =>
        openLightbox(previewMeta.url, work, zoomTrigger),
      );
    }

    const previewImage = zoomTrigger ? $(".modal-preview-image", zoomTrigger) : null;
    if (previewImage) {
      const syncPreviewShape = () => {
        const isTall =
          previewImage.naturalWidth > 0 &&
          previewImage.naturalHeight / previewImage.naturalWidth > 2.2;
        preview.classList.toggle("has-tall-preview", isTall);
      };
      if (previewImage.complete) syncPreviewShape();
      else previewImage.addEventListener("load", syncPreviewShape, { once: true });
    }

    const downloadAction = sourceUrl
      ? `
        <a
          class="btn btn-primary"
          href="${escapeHtml(sourceUrl)}"
          download="${escapeHtml(sourceName)}"
        >
          下载 ${escapeHtml(formatLabel(work))} 源文件
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M10 3.5v9m-3.5-3.2L10 12.8l3.5-3.5M4 15.5h12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </a>
      `
      : "";


    const hasZoomablePreview =
      previewMeta.kind !== "pdf" &&
      previewMeta.kind !== "video" &&
      Boolean(previewMeta.url);
    const note = isDemo
      ? hasZoomablePreview
        ? "这是用于展示版式的示例作品。点击预览图可放大查看；上传真实源文件后可直接下载原件。"
        : "这是用于展示版式的示例作品。进入“作品管理”上传真实文件后，这里会自动变为可下载的源文件。"
      : previewMeta.kind === "video"
        ? "可直接在站内播放视频。下载按钮会保留原文件格式，不会修改源文件。"
        : previewMeta.kind === "pdf"
          ? "可直接在站内阅读 PDF。下载按钮会保留原文件格式，不会修改源文件。"
          : hasZoomablePreview
            ? `点击预览图可全屏放大查看${previewMeta.isCustom ? "当前导出预览图" : "原图"}。下载按钮只下载源文件，不会修改原件。`
            : "源文件保留原格式供下载。";

    content.innerHTML = `
      <p class="modal-kicker">
        <span>${escapeHtml(categoryLabel(work))}</span>
        <i></i>
        <span>${escapeHtml(work.year || "持续创作")}</span>
        ${work.demo ? "<i></i><span>示例作品</span>" : ""}
      </p>
      <h2 class="modal-title" id="modalTitle">${escapeHtml(work.title)}</h2>
      <p class="modal-subtitle">${escapeHtml(work.subtitle || work.role || "")}</p>
      <p class="modal-description">${escapeHtml(work.description || "这件作品暂时还没有添加详细介绍。")}</p>
      ${
        work.excerpt
          ? `<blockquote class="modal-excerpt">${escapeHtml(work.excerpt)}</blockquote>`
          : ""
      }
      <dl class="modal-details">
        <div>
          <dt>文件格式</dt>
          <dd>${escapeHtml(formatLabel(work))}</dd>
        </div>
        <div>
          <dt>创作角色</dt>
          <dd title="${escapeHtml(work.role || "")}">${escapeHtml(work.role || "个人创作")}</dd>
        </div>
        <div>
          <dt>源文件名</dt>
          <dd title="${escapeHtml(sourceName)}">${escapeHtml(sourceName)}</dd>
        </div>
        <div>
          <dt>文件大小</dt>
          <dd>${escapeHtml(fileSizeLabel)}</dd>
        </div>
      </dl>
      ${
        tags.length
          ? `<div class="modal-tags">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>`
          : ""
      }
      <div class="modal-actions">
        ${downloadAction}
        <button class="btn btn-secondary" id="copyWorkLink" type="button">复制链接</button>
      </div>
      <p class="modal-note">${escapeHtml(note)}</p>
    `;

    const copyButton = $("#copyWorkLink");
    if (copyButton) {
      copyButton.addEventListener("click", async () => {
        const url = `${window.location.origin}${window.location.pathname}?work=${encodeURIComponent(work.id)}`;
        const copied = await copyText(url);
        showToast(copied ? "作品链接已复制" : "复制失败，请手动复制浏览器地址");
      });
    }
  }

  function updateWorkUrl(workId) {
    const url = new URL(window.location.href);
    if (workId) {
      url.searchParams.set("work", workId);
    } else {
      url.searchParams.delete("work");
    }
    window.history.replaceState(workId ? { work: workId } : {}, "", url);
  }

  function openModal(work, options = {}) {
    if (!work) return;
    closeLightbox({ restoreFocus: false });
    if (!options.skipUrl) updateWorkUrl(work.id);
    state.activeWorkId = work.id;
    if (!state.lastFocused && document.activeElement instanceof HTMLElement) {
      state.lastFocused = document.activeElement;
    }

    renderModal(work);
    const modal = $("#workModal");
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    window.setTimeout(() => $(".modal-dialog").focus(), 40);
  }

  function closeModal() {
    closeLightbox({ restoreFocus: false });
    const modal = $("#workModal");
    if (!modal.classList.contains("is-open")) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    state.activeWorkId = null;
    updateWorkUrl(null);
    if (state.lastFocused && document.contains(state.lastFocused)) {
      state.lastFocused.focus({ preventScroll: true });
    }
    state.lastFocused = null;
  }

  function trapModalFocus(event) {
    if (event.key !== "Tab") return;
    const modal = $("#workModal");
    if (!modal.classList.contains("is-open")) return;
    const focusable = $$(
      'button:not([disabled]), a[href], iframe, [tabindex]:not([tabindex="-1"])',
      $(".modal-dialog"),
    ).filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function syncLightboxImageShape() {
    const lightbox = $("#previewLightbox");
    const image = $("#lightboxImage");
    const stage = $("#lightboxStage");
    const isTall =
      image.naturalWidth > 0 && image.naturalHeight / image.naturalWidth > 2.2;
    lightbox.classList.toggle("is-tall", isTall);
    stage.scrollTop = 0;
  }

  function openLightbox(url, work, trigger) {
    const safeSource = safeUrl(url);
    if (!safeSource) return;
    state.lightboxOpen = true;
    state.lastLightboxFocus =
      trigger instanceof HTMLElement ? trigger : document.activeElement;

    const lightbox = $("#previewLightbox");
    const image = $("#lightboxImage");
    lightbox.classList.remove("is-tall");
    image.onload = () => syncLightboxImageShape();
    image.src = safeSource;
    image.alt = work.coverAlt || `${work.title} 作品预览`;
    $("#lightboxType").textContent = formatLabel(work);
    $("#lightboxTitle").textContent = work.title || "作品预览";
    $("#lightboxSubtitle").textContent =
      work.subtitle || work.role || categoryLabel(work);

    if (image.complete && image.naturalWidth > 0) syncLightboxImageShape();
    lightbox.classList.add("is-open");
    lightbox.setAttribute("aria-hidden", "false");
    window.setTimeout(() => $("#lightboxClose").focus(), 40);
  }

  function closeLightbox(options = {}) {
    const lightbox = $("#previewLightbox");
    if (!lightbox || !lightbox.classList.contains("is-open")) return;
    state.lightboxOpen = false;
    lightbox.classList.remove("is-open");
    lightbox.setAttribute("aria-hidden", "true");

    if (
      options.restoreFocus !== false &&
      state.lastLightboxFocus instanceof HTMLElement &&
      document.contains(state.lastLightboxFocus)
    ) {
      state.lastLightboxFocus.focus({ preventScroll: true });
    }
    state.lastLightboxFocus = null;
  }

  function trapLightboxFocus(event) {
    if (event.key !== "Tab") return;
    const lightbox = $("#previewLightbox");
    if (!lightbox.classList.contains("is-open")) return;
    const focusable = $$(
      'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      $(".lightbox-dialog", lightbox),
    ).filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openWorkFromUrl() {
    const workId = new URLSearchParams(window.location.search).get("work");
    if (!workId) return;
    const work = state.works.find((item) => item.id === workId);
    if (work) openModal(work, { skipUrl: true });
  }

  function initHeroCarousel() {
    const root = $("#heroCarousel");
    if (!root) return;
    const works = state.works.filter((work) => safeUrl(work.cover)).slice(0, 8);
    const track = $("#carouselTrack");
    const viewport = $("#carouselViewport");
    const dots = $("#carouselDots");
    if (!works.length) {
      root.classList.add("is-empty");
      $("#carouselTitle").textContent = "作品正在整理中";
      return;
    }

    let active = 0;
    const count = works.length;
    track.innerHTML = works
      .map((work) => {
        const cover = safeUrl(work.cover);
        return `
          <button
            class="carousel-card"
            type="button"
            data-carousel-index="${works.indexOf(work)}"
            aria-label="轮换到《${escapeHtml(work.title)}》"
            tabindex="-1"
          >
            <span class="carousel-card-inner">
              <img
                src="${escapeHtml(cover)}"
                alt="${escapeHtml(work.coverAlt || `${work.title} 作品封面`)}"
                loading="${works.indexOf(work) < 2 ? "eager" : "lazy"}"
                decoding="async"
                draggable="false"
              />
              <span class="carousel-card-badge">${escapeHtml(categoryShort(work))}</span>
              <span class="carousel-card-format">${escapeHtml(formatLabel(work))}</span>
              <span class="carousel-card-open">
                <span>查看作品</span>
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M5 10h10m-4-4 4 4-4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
            </span>
          </button>
        `;
      })
      .join("");

    dots.innerHTML = works
      .map(
        (work, index) =>
          `<button class="carousel-dot" type="button" data-carousel-dot="${index}" aria-label="切换到《${escapeHtml(work.title)}》" aria-pressed="false"></button>`,
      )
      .join("");

    const cards = $$(".carousel-card", track);
    const dotElements = $$(".carousel-dot", dots);

    function wrappedOffset(index, current) {
      let diff = index - current;
      if (diff > count / 2) diff -= count;
      if (diff < -count / 2) diff += count;
      return diff;
    }

    function updateCarousel() {
      const width = viewport.clientWidth || 500;
      const spacing = Math.min(142, Math.max(78, width * 0.275));
      cards.forEach((card, index) => {
        const diff = wrappedOffset(index, active);
        const abs = Math.abs(diff);
        const visible = abs <= 3;
        const x = diff * spacing;
        const y = abs * 11;
        const rotation = diff * -18;
        const roll = diff * -1.6;
        const scale = Math.max(0.68, 1 - abs * 0.078);
        const opacity = visible ? Math.max(0.16, 1 - abs * 0.13) : 0;
        const brightness = Math.max(0.78, 1 - abs * 0.045);
        const saturation = Math.max(0.7, 1 - abs * 0.055);
        const isActive = diff === 0;

        card.style.setProperty("--x", `${x.toFixed(1)}px`);
        card.style.setProperty("--y", `${y.toFixed(1)}px`);
        card.style.setProperty("--rot", `${rotation.toFixed(1)}deg`);
        card.style.setProperty("--roll", `${roll.toFixed(1)}deg`);
        card.style.setProperty("--scale", scale.toFixed(3));
        card.style.setProperty("--card-opacity", opacity.toFixed(3));
        card.style.setProperty("--z", String(Math.round(30 - abs * 4)));
        card.style.setProperty("--brightness", brightness.toFixed(3));
        card.style.setProperty("--saturation", saturation.toFixed(3));
        card.classList.toggle("is-active", isActive);
        card.setAttribute("aria-hidden", visible ? "false" : "true");
        card.style.pointerEvents = visible ? "auto" : "none";
        card.tabIndex = isActive ? 0 : -1;
        card.setAttribute(
          "aria-label",
          isActive ? `查看作品《${works[index].title}》` : `轮换到《${works[index].title}》`,
        );
      });

      dotElements.forEach((dot, index) => {
        const isActive = index === active;
        dot.classList.toggle("is-active", isActive);
        dot.setAttribute("aria-pressed", isActive ? "true" : "false");
        dot.setAttribute("aria-label", `查看第 ${index + 1} 件作品《${works[index].title}》`);
      });

      const work = works[active];
      $("#carouselCounter").textContent = `${String(active + 1).padStart(2, "0")} / ${String(count).padStart(2, "0")}`;
      $("#carouselCategory").textContent = categoryLabel(work);
      $("#carouselTitle").textContent = work.title || "未命名作品";
      $("#carouselSubtitle").textContent =
        work.subtitle || work.role || `${formatLabel(work)} 作品`;
    }

    function setActive(nextIndex) {
      active = (nextIndex + count) % count;
      updateCarousel();
    }

    $("#carouselPrev").addEventListener("click", () => setActive(active - 1));
    $("#carouselNext").addEventListener("click", () => setActive(active + 1));
    dots.addEventListener("click", (event) => {
      const dot = event.target.closest("[data-carousel-dot]");
      if (!dot) return;
      setActive(Number(dot.dataset.carouselDot));
    });

    let suppressClick = false;
    cards.forEach((card, index) => {
      card.addEventListener("click", (event) => {
        if (suppressClick) {
          event.preventDefault();
          return;
        }
        if (index !== active) {
          setActive(index);
          return;
        }
        openModal(works[index]);
      });
    });

    let pointerStart = null;
    let pointerMoved = false;
    viewport.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
      pointerMoved = false;
    });
    viewport.addEventListener("pointermove", (event) => {
      if (!pointerStart) return;
      const dx = event.clientX - pointerStart.x;
      const dy = event.clientY - pointerStart.y;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        pointerMoved = true;
        viewport.classList.add("is-dragging");
        try {
          viewport.setPointerCapture(pointerStart.id);
        } catch {
          // Pointer capture is optional.
        }
      }
    });
    function finishDrag(event) {
      if (!pointerStart) return;
      const dx = (event.clientX ?? pointerStart.x) - pointerStart.x;
      const dy = (event.clientY ?? pointerStart.y) - pointerStart.y;
      const moved = pointerMoved || Math.abs(dx) > 45;
      viewport.classList.remove("is-dragging");
      try {
        viewport.releasePointerCapture(pointerStart.id);
      } catch {
        // Pointer capture is optional.
      }
      pointerStart = null;
      pointerMoved = false;
      if (moved && Math.abs(dx) > Math.abs(dy)) {
        suppressClick = true;
        setActive(active + (dx < 0 ? 1 : -1));
        window.setTimeout(() => {
          suppressClick = false;
        }, 360);
      }
    }
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", () => {
      pointerStart = null;
      pointerMoved = false;
      viewport.classList.remove("is-dragging");
    });

    let lastWheelAt = 0;
    viewport.addEventListener(
      "wheel",
      (event) => {
        const horizontal =
          Math.abs(event.deltaX) > Math.abs(event.deltaY) && Math.abs(event.deltaX) > 12;
        if (!horizontal) return;
        event.preventDefault();
        const now = Date.now();
        if (now - lastWheelAt < 360) return;
        lastWheelAt = now;
        setActive(active + (event.deltaX > 0 ? 1 : -1));
      },
      { passive: false },
    );

    viewport.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setActive(active - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setActive(active + 1);
      } else if (event.key === "Home") {
        event.preventDefault();
        setActive(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setActive(count - 1);
      }
    });

    let resizeFrame = null;
    window.addEventListener("resize", () => {
      window.cancelAnimationFrame(resizeFrame);
      resizeFrame = window.requestAnimationFrame(updateCarousel);
    });

    updateCarousel();
    window.setTimeout(updateCarousel, 120);
  }

  function bindEvents() {
    $("#categoryFilters").addEventListener("click", (event) => {
      const button = event.target.closest("[data-filter]");
      if (!button) return;
      setFilter(button.dataset.filter);
    });

    $("#searchInput").addEventListener("input", (event) => {
      setQuery(event.target.value);
    });

    $("#searchClear").addEventListener("click", () => {
      setQuery("");
      $("#searchInput").focus();
    });

    $("#resetFilters").addEventListener("click", resetFilters);
    $("#emptyReset").addEventListener("click", resetFilters);

    $("#worksGrid").addEventListener("click", (event) => {
      const card = event.target.closest("[data-work-id]");
      if (!card) return;
      const work = state.works.find((item) => item.id === card.dataset.workId);
      openModal(work);
    });

    $("#worksGrid").addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target.closest("[data-work-id]");
      if (!card) return;
      event.preventDefault();
      const work = state.works.find((item) => item.id === card.dataset.workId);
      openModal(work);
    });

    $("#modalClose").addEventListener("click", closeModal);
    $$("[data-modal-close]").forEach((element) => element.addEventListener("click", closeModal));
    $("#lightboxClose").addEventListener("click", () => closeLightbox());
    $$("[data-lightbox-close]").forEach((element) =>
      element.addEventListener("click", () => closeLightbox()),
    );
    const lightboxDialog = $("#previewLightbox .lightbox-dialog");
    lightboxDialog.addEventListener("keydown", trapLightboxFocus);
    lightboxDialog.addEventListener("click", (event) => {
      if (event.target.closest("button, a, input, select, textarea")) return;
      if (event.target === $("#lightboxImage")) return;
      if (
        event.target === $("#lightboxStage") &&
        event.offsetX > event.target.clientWidth - 18
      ) {
        return;
      }
      closeLightbox();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if ($("#previewLightbox").classList.contains("is-open")) {
          closeLightbox();
          return;
        }
        if ($("#workModal").classList.contains("is-open")) closeModal();
        closeMobileMenu();
      }
    });
    $(".modal-dialog").addEventListener("keydown", trapModalFocus);

    window.addEventListener("popstate", () => {
      const workId = new URLSearchParams(window.location.search).get("work");
      if (!workId) {
        closeModal();
        return;
      }
      const work = state.works.find((item) => item.id === workId);
      if (work) {
        openModal(work, { skipUrl: true });
      } else {
        closeModal();
      }
    });

    $("#copyEmail").addEventListener("click", async () => {
      const email = $("#copyEmail").dataset.email || "hello@example.com";
      const copied = await copyText(email);
      showToast(copied ? "邮箱已复制" : `邮箱：${email}`);
    });

    const navToggle = $("#navToggle");
    navToggle.addEventListener("click", () => {
      const menu = $("#mobileMenu");
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      navToggle.setAttribute("aria-expanded", willOpen ? "true" : "false");
      navToggle.setAttribute("aria-label", willOpen ? "关闭导航菜单" : "打开导航菜单");
    });

    $$("#mobileMenu a").forEach((link) => link.addEventListener("click", closeMobileMenu));
    document.addEventListener("click", (event) => {
      const menu = $("#mobileMenu");
      if (menu.hidden) return;
      if (!event.target.closest(".site-header")) closeMobileMenu();
    });
  }

  function closeMobileMenu() {
    const menu = $("#mobileMenu");
    const toggle = $("#navToggle");
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "打开导航菜单");
  }

  function bindScrollEffects() {
    const header = $("#siteHeader");
    const backToTop = $("#backToTop");
    let ticking = false;

    const update = () => {
      const scrolled = window.scrollY > 28;
      header.classList.toggle("is-scrolled", scrolled);
      backToTop.classList.toggle("is-visible", window.scrollY > 720);
      ticking = false;
    };

    window.addEventListener(
      "scroll",
      () => {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(update);
      },
      { passive: true },
    );
    update();

    backToTop.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    const sectionLinks = $$(".nav-links a");
    const sections = ["works", "about", "contact"]
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    if ("IntersectionObserver" in window && sections.length) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            sectionLinks.forEach((link) => {
              link.classList.toggle("active", link.getAttribute("href") === `#${entry.target.id}`);
            });
          });
        },
        { rootMargin: "-38% 0px -52% 0px", threshold: 0 },
      );
      sections.forEach((section) => observer.observe(section));
    }
  }

  async function init() {
    bindEvents();
    bindScrollEffects();

    try {
      const data = await loadPortfolio();
      state.data = data;
      state.works = data.works;
      applySite(data.site || {});
      updateFilterCounts();
      renderWorks();
      initHeroCarousel();
      openWorkFromUrl();
    } catch {
      $("#worksResultText").textContent = "作品数据加载失败";
      $("#worksGrid").innerHTML = "";
      $("#worksEmpty").hidden = false;
      showToast("无法读取作品数据，请通过本地服务器打开页面");
    }
  }

  init();
})();
