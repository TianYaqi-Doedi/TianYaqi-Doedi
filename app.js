(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const categoryMeta = {
    writing: { label: "小说与文字", short: "文字" },
    visual: { label: "图像设计", short: "图像" },
    document: { label: "文档与版式", short: "文档" },
    video: { label: "视频剪辑", short: "影像" },
  };

  const imageExtensions = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
  const videoExtensions = new Set(["mp4", "mov", "webm", "m4v"]);
  const defaultTagline = "MossField: \nGrow With Heart";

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
    openingTimer: null,
    previewRenderId: 0,
    preloadTimer: null,
    preloadedPreviews: new Set(),
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function trimText(value, maxLength = 150) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength).trim()}…`;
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
    const isLocalServer = ["127.0.0.1", "localhost", "::1"].includes(window.location.hostname);
    const sources = isLocalServer ? ["/api/works", "data/works.json"] : ["data/works.json"];
    let lastError = null;

    for (const source of sources) {
      try {
        const response = await fetch(source, isLocalServer ? { cache: "no-store" } : {});
        if (!response.ok) continue;
        const data = await response.json();
        if (data && Array.isArray(data.works)) return data;
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || new Error("无法加载作品数据");
  }

  function renderTagline(value) {
    const title = $("#hero-title");
    if (!title) return;
    title.classList.remove("is-manual-lines");
    const text = String(value || defaultTagline).trim() || defaultTagline;
    const manualLines = text
      .split(/\r?\n/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (manualLines.length > 1) {
      title.classList.add("is-manual-lines");
      title.innerHTML = manualLines
        .map((line, index) => {
          const className = index === 1 ? ' class="indent"' : "";
          const typography = escapeHtml(line).replace(
            /([rR])([tT])/g,
            '$1<span class="rt-pair-gap">$2</span>',
          );
          return `<span${className}>${typography}</span>`;
        })
        .join("");
      return;
    }

    const parts = text.split(/[，,]/).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1) {
      const first = parts.shift();
      title.innerHTML =
        `<span>${escapeHtml(first)}，</span>` +
        `<span class="indent">${escapeHtml(parts.join("，"))}</span>`;
    } else {
      title.innerHTML = `<span>${escapeHtml(text)}</span>`;
    }
  }

  function applySite(site = {}) {
    const brand = site.brand || "MossField";
    const email = site.email || "18358904705@163.com";
    const owner = site.owner || "田雅琪";
    const role = site.role || "写作者 / 视觉设计";
    const location = site.location || "中国 · 杭州";
    const year = String(new Date().getFullYear());

    document.title = `${brand} · 作品集`;
    const description = $('meta[name="description"]');
    if (description) {
      description.setAttribute("content", `${brand} 作品集：${site.intro || "文字、图像、版式与影像创作档案。"}`);
    }
    const ogTitle = $('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute("content", `${brand} · 作品集`);
    const ogDescription = $('meta[property="og:description"]');
    if (ogDescription) {
      ogDescription.setAttribute(
        "content",
        String(site.tagline || defaultTagline).replace(/\s*\r?\n+\s*/g, " "),
      );
    }

    $("#brandName").textContent = brand;
    $("#brandLink").setAttribute("aria-label", `${brand} 作品集首页`);
    $("#issueBrand").textContent = brand;
    $("#issueYear").textContent = year;
    $("#footerBrand").textContent = brand;
    $("#footerOwner").textContent = owner;
    $("#footerYear").textContent = year;
    $("#heroRole").textContent = role;
    $("#heroLocation").textContent = location;
    $("#heroIntro").textContent = site.intro || "";
    renderTagline(site.tagline);

    const aboutTitle = String(site.aboutTitle || "造物的喜悦").replace(/[。.!！]+$/g, "");
    $("#about-title").textContent = `“${aboutTitle}。”`;
    $("#aboutLead").textContent =
      `这里是${owner}的作品档案。文字、图像、版式与影像并不是彼此分开的门类，它们都来自同一种缓慢展开的创造过程。`;
    const paragraphs =
      Array.isArray(site.about) && site.about.length
        ? site.about
        : ["这个空间是一份持续生长的创作档案。每一件作品都保留了原始文件，方便阅读、预览与下载。"];
    $("#aboutBody").innerHTML = paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("");

    $("#contactAvailability").textContent = site.availability || "欢迎交流与合作";
    $("#contactLocation").textContent = location;
    $("#contactEmail").href = `mailto:${email}`;
    $("#contactEmail").textContent = email;
    $("#copyEmail").dataset.email = email;
  }

  function findHeroWork() {
    const heroId = state.data?.site?.heroWorkId;
    const explicit = heroId
      ? state.works.find((work) => work.id === heroId && safeUrl(work.cover))
      : null;
    if (explicit) return explicit;
    return (
      state.works.find((work) => work.featured && safeUrl(work.cover)) ||
      state.works.find((work) => safeUrl(work.cover)) ||
      state.works[0] ||
      null
    );
  }

  function generatedCoverHtml(work) {
    const brand = state.data?.site?.brand || "MossField";
    const brandEn = state.data?.site?.brandEn || "PORTFOLIO";
    return `
      <div class="generated-cover">
        <span class="generated-mark">${escapeHtml(brand)}</span>
        <span>
          <span class="generated-kicker">${escapeHtml(brandEn)} · ${escapeHtml(work.year || "")}</span>
          <span class="generated-title">${escapeHtml(work.title || "未命名作品")}</span>
          <span class="generated-format">${escapeHtml(formatLabel(work))}</span>
        </span>
      </div>
    `;
  }

  function coverHtml(work, options = {}) {
    const cover = safeUrl(work.cover);
    if (!cover) return generatedCoverHtml(work);
    const large = safeUrl(work.coverLarge) || cover;
    const width = Number(work.displayWidth) || 0;
    const height = Number(work.displayHeight) || 0;
    const loading = options.eager ? "eager" : "lazy";
    const priority = options.eager ? "high" : "low";
    let responsiveAttrs = "";
    if (large !== cover && width > 0 && height > 0) {
      const smallScale = Math.min(1, 720 / Math.max(width, height));
      const smallWidth = Math.max(1, Math.round(width * smallScale));
      const sizes = options.sizes || "100vw";
      responsiveAttrs =
        ` srcset="${escapeHtml(cover)} ${smallWidth}w, ${escapeHtml(large)} ${width}w"` +
        ` sizes="${escapeHtml(sizes)}"`;
    }
    const dimensionAttrs =
      width > 0 && height > 0 ? ` width="${width}" height="${height}"` : "";
    return `
      <img
        src="${escapeHtml(large)}"${responsiveAttrs}${dimensionAttrs}
        alt="${escapeHtml(work.coverAlt || `${work.title} 作品封面`)}"
        loading="${loading}"
        fetchpriority="${priority}"
        decoding="async"
      >
    `;
  }

  function workHref(work) {
    return `?work=${encodeURIComponent(work.id)}`;
  }

  function workNumber(work) {
    const index = state.works.findIndex((item) => item.id === work.id);
    return String(index >= 0 ? index + 1 : 1).padStart(2, "0");
  }

  function renderHero() {
    const host = $("#heroArt");
    const work = findHeroWork();
    if (!work) {
      host.innerHTML = `
        <div class="generated-cover">
          <span class="generated-mark">MossField</span>
          <span class="generated-title">作品正在整理中</span>
        </div>
      `;
      return;
    }

    const summary = work.subtitle || work.description || work.role || `${formatLabel(work)} 作品`;
    host.dataset.workId = work.id;
    host.innerHTML = `
      <a
        class="work-image-link"
        href="${escapeHtml(workHref(work))}"
        data-work-id="${escapeHtml(work.id)}"
        aria-label="打开《${escapeHtml(work.title)}》作品详情"
      >
        ${coverHtml(work, {
          eager: true,
          sizes: "(max-width: 820px) 88vw, (max-width: 1120px) 43vw, 34vw",
        })}
      </a>
      <figcaption>
        <span class="caption-number">${escapeHtml(workNumber(work))}</span>
        <div>
          <strong>
            <a href="${escapeHtml(workHref(work))}" data-work-id="${escapeHtml(work.id)}">${escapeHtml(work.title)}</a>
          </strong>
          <p>${escapeHtml(categoryLabel(work))} · ${escapeHtml(formatLabel(work))} · ${escapeHtml(work.year || "")}<br>${escapeHtml(trimText(summary, 88))}</p>
        </div>
      </figcaption>
    `;
  }

  function renderAboutFigure() {
    const host = $("#aboutFigure");
    const hero = findHeroWork();
    const work =
      state.works.find((item) => item.category === "writing" && safeUrl(item.cover)) ||
      state.works.find((item) => item.id !== hero?.id && safeUrl(item.cover)) ||
      hero;

    if (!work) {
      host.innerHTML = "";
      return;
    }

    const summary = work.subtitle || trimText(work.description, 72);
    host.innerHTML = `
      <a
        class="work-image-link"
        href="${escapeHtml(workHref(work))}"
        data-work-id="${escapeHtml(work.id)}"
        aria-label="打开《${escapeHtml(work.title)}》作品详情"
      >
        ${coverHtml(work, { sizes: "(max-width: 820px) 88vw, 30vw" })}
      </a>
      <figcaption>
        <span class="caption-number">${escapeHtml(workNumber(work))}</span>
        <div>
          <strong>
            <a href="${escapeHtml(workHref(work))}" data-work-id="${escapeHtml(work.id)}">${escapeHtml(work.title)}</a>
          </strong>
          <p>${escapeHtml(categoryLabel(work))} · ${escapeHtml(formatLabel(work))} · ${escapeHtml(work.year || "")}<br>${escapeHtml(summary)}</p>
        </div>
      </figcaption>
    `;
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

  function renderWorkEntry(work, visibleIndex) {
    const reversed = visibleIndex % 2 === 1 ? " is-reversed" : "";
    const description = work.description || work.excerpt || work.subtitle || "这件作品暂时还没有添加详细介绍。";
    const tags = Array.isArray(work.tags) ? work.tags.slice(0, 5) : [];
    const href = escapeHtml(workHref(work));
    const id = escapeHtml(work.id);
    const title = escapeHtml(work.title || "未命名作品");

    return `
      <article class="work-entry${reversed}" data-entry-id="${id}">
        <a
          class="work-image-link"
          href="${href}"
          data-work-id="${id}"
          aria-label="打开《${title}》作品详情"
        >
          <figure>${coverHtml(work, {
            sizes: "(max-width: 820px) 88vw, (max-width: 1180px) 64vw, 40vw",
          })}</figure>
        </a>
        <div class="work-caption">
          <p class="serial">${escapeHtml(workNumber(work))} / ${escapeHtml(categoryLabel(work))} · ${escapeHtml(formatLabel(work))} · ${escapeHtml(work.year || "")}</p>
          <h3>${title}</h3>
          <p>${escapeHtml(description)}</p>
          ${
            tags.length
              ? `<div class="work-tags">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>`
              : ""
          }
          <a class="text-link" href="${href}" data-work-id="${id}">打开作品与源文件 →</a>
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
  }

  function renderWorks() {
    const visible = getVisibleWorks();
    const grid = $("#worksGrid");
    const empty = $("#worksEmpty");
    const result = $("#worksResultText");
    const hasFilter = state.activeFilter !== "all" || Boolean(state.query.trim());

    grid.innerHTML = visible.map(renderWorkEntry).join("");
    grid.hidden = visible.length === 0;
    empty.hidden = visible.length !== 0;
    $("#resetFilters").hidden = !hasFilter;

    if (!visible.length) {
      result.textContent = "当前条件下没有作品";
      return;
    }
    if (state.query.trim()) {
      result.textContent = `找到 ${visible.length} 件与“${state.query.trim()}”相关的作品`;
    } else if (state.activeFilter !== "all") {
      result.textContent = `${categoryMeta[state.activeFilter].label} · ${visible.length} 件`;
    } else {
      result.textContent = `全部作品 · ${visible.length} 件`;
    }
  }

  function setFilter(filter) {
    if (!Object.prototype.hasOwnProperty.call(categoryMeta, filter) && filter !== "all") return;
    state.activeFilter = filter;
    $$(".filter-link").forEach((button) => {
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
    $$(".filter-link").forEach((button) => {
      const active = button.dataset.filter === "all";
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    renderWorks();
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

  function preloadWorkPreview(workId) {
    const work = state.works.find((item) => item.id === workId);
    if (!work) return;
    const preview = previewInfo(work);
    const url = safeUrl(preview?.url);
    if (!url || preview.kind === "cover" || state.preloadedPreviews.has(url)) return;
    state.preloadedPreviews.add(url);

    if (preview.kind === "image") {
      const image = new Image();
      image.decoding = "async";
      if ("fetchPriority" in image) image.fetchPriority = "low";
      image.src = url;
      if (typeof image.decode === "function") {
        image.decode().catch(() => {
          state.preloadedPreviews.delete(url);
        });
      }
      return;
    }

    if (preview.kind === "pdf") {
      fetch(url, { cache: "force-cache", credentials: "same-origin" }).catch(() => {
        state.preloadedPreviews.delete(url);
      });
    }
  }

  function schedulePreviewPreload(trigger, delay = 80) {
    const workId = trigger?.dataset?.workId;
    if (!workId) return;
    window.clearTimeout(state.preloadTimer);
    state.preloadTimer = window.setTimeout(() => preloadWorkPreview(workId), delay);
  }

  function renderZoomableImage(work, url) {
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
          alt="${escapeHtml(work.coverAlt || `${work.title} 作品预览`)}"
          fetchpriority="high"
          decoding="async"
        >
      </button>
    `;
  }

  function renderPreview(work) {
    const preview = previewInfo(work);
    if (preview.kind === "video") {
      const posterAttr = preview.poster ? ` poster="${escapeHtml(preview.poster)}"` : "";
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
          loading="eager"
        ></iframe>
      `;
    }

    if (preview.url) return renderZoomableImage(work, preview.url);
    return generatedCoverHtml(work);
  }

  function renderModal(work) {
    const previewHost = $("#modalPreview");
    const previewRenderId = ++state.previewRenderId;
    const content = $("#modalContent");
    const sourceUrl = safeUrl(work.sourceUrl);
    const tags = Array.isArray(work.tags) ? work.tags : [];
    const isDemo = Boolean(work.demo) || !sourceUrl;
    const sourceName = work.filename || `${work.title}.${work.format || "file"}`;
    const fileSize = work.sourceSize || (isDemo ? "待替换" : "原始文件");
    const previewMeta = previewInfo(work);
    const loadingDownloadAction = sourceUrl
      ? `
        <a
          class="button"
          href="${escapeHtml(sourceUrl)}"
          download="${escapeHtml(sourceName)}"
          target="_blank"
          rel="noreferrer"
        >
          直接下载源文件
        </a>
      `
      : "";

    previewHost.classList.remove("has-tall-preview");
    previewHost.classList.add("is-loading");
    previewHost.innerHTML = `
      <div class="preview-loading" role="status" aria-live="polite">
        <strong>正在加载中</strong>
        <p>由于文件较大，可能需要较长时间加载，推荐直接下载源文件查看。</p>
        ${loadingDownloadAction}
      </div>
      ${renderPreview(work)}
    `;

    const finishLoading = () => {
      if (state.previewRenderId === previewRenderId) {
        previewHost.classList.remove("is-loading");
      }
    };
    const failLoading = () => {
      if (state.previewRenderId !== previewRenderId) return;
      const title = $(".preview-loading strong", previewHost);
      const message = $(".preview-loading p", previewHost);
      if (title) title.textContent = "预览加载失败";
      if (message) {
        message.textContent =
          "由于文件较大或网络不稳定，预览暂时无法显示，推荐直接下载源文件查看。";
      }
    };

    const zoomTrigger = $(".preview-zoom-trigger", previewHost);
    if (zoomTrigger && previewMeta.url) {
      zoomTrigger.addEventListener("click", () => openLightbox(previewMeta.url, work, zoomTrigger));
    }

    const previewImage = zoomTrigger ? $(".modal-preview-image", zoomTrigger) : null;
    if (previewImage) {
      const syncShape = () => {
        const isTall =
          previewImage.naturalWidth > 0 &&
          previewImage.naturalHeight / previewImage.naturalWidth > 2.2;
        previewHost.classList.toggle("has-tall-preview", isTall);
      };
      if (previewImage.complete && previewImage.naturalWidth > 0) {
        syncShape();
        finishLoading();
      } else if (previewImage.complete) {
        failLoading();
      } else {
        previewImage.addEventListener(
          "load",
          () => {
            syncShape();
            finishLoading();
          },
          { once: true },
        );
        previewImage.addEventListener("error", failLoading, { once: true });
      }
    } else {
      const previewFrame = $(".modal-preview-pdf", previewHost);
      const previewVideo = $(".modal-preview-video", previewHost);
      if (previewFrame) {
        previewFrame.addEventListener("load", finishLoading, { once: true });
        previewFrame.addEventListener("error", failLoading, { once: true });
      } else if (previewVideo) {
        previewVideo.addEventListener("loadeddata", finishLoading, { once: true });
        previewVideo.addEventListener("error", failLoading, { once: true });
      } else {
        finishLoading();
      }
    }

    const downloadAction = sourceUrl
      ? `
        <a
          class="button"
          href="${escapeHtml(sourceUrl)}"
          download="${escapeHtml(sourceName)}"
          target="_blank"
          rel="noreferrer"
        >
          下载 ${escapeHtml(formatLabel(work))} 源文件
        </a>
      `
      : "";
    const pdfOpenAction =
      previewMeta.kind === "pdf" && previewMeta.url
        ? `
          <a
            class="button button-quiet"
            href="${escapeHtml(previewMeta.url)}"
            target="_blank"
            rel="noreferrer"
          >
            在新窗口打开 PDF
          </a>
        `
        : "";

    const canZoom =
      previewMeta.kind !== "pdf" &&
      previewMeta.kind !== "video" &&
      Boolean(previewMeta.url);
    const note = isDemo
      ? canZoom
        ? "点击预览图可全屏放大查看。上传真实源文件后可直接下载原件。"
        : "这是一件示例作品。上传真实文件后，这里会自动变为可下载的源文件。"
      : previewMeta.kind === "video"
        ? "可直接在站内播放视频。下载按钮会保留原文件格式，不会修改源文件。"
        : previewMeta.kind === "pdf"
          ? "正在站内加载 PDF。若浏览器未自动显示，可点击“在新窗口打开 PDF”。下载按钮会保留原文件格式。"
          : canZoom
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
        <div><dt>文件格式</dt><dd>${escapeHtml(formatLabel(work))}</dd></div>
        <div><dt>创作角色</dt><dd>${escapeHtml(work.role || "个人创作")}</dd></div>
        <div><dt>源文件名</dt><dd title="${escapeHtml(sourceName)}">${escapeHtml(sourceName)}</dd></div>
        <div><dt>文件大小</dt><dd>${escapeHtml(fileSize)}</dd></div>
      </dl>
      ${
        tags.length
          ? `<div class="modal-tags">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>`
          : ""
      }
      <div class="modal-actions">
        ${pdfOpenAction}
        ${downloadAction}
        <button class="button button-quiet" id="copyWorkLink" type="button">复制链接</button>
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
    if (workId) url.searchParams.set("work", workId);
    else url.searchParams.delete("work");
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
    const dialog = $(".modal-dialog", modal);
    dialog.scrollTop = 0;
    window.setTimeout(() => dialog.focus(), 40);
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
    const dialog = $(".modal-dialog", modal);
    const focusable = $$(
      'button:not([disabled]), a[href], iframe, [tabindex]:not([tabindex="-1"])',
      dialog,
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

  function syncLightboxShape() {
    const lightbox = $("#previewLightbox");
    const image = $("#lightboxImage");
    const isTall = image.naturalWidth > 0 && image.naturalHeight / image.naturalWidth > 2.2;
    lightbox.classList.toggle("is-tall", isTall);
    $("#lightboxStage").scrollTop = 0;
  }

  function openLightbox(url, work, trigger) {
    const safeSource = safeUrl(url);
    if (!safeSource) return;
    state.lightboxOpen = true;
    state.lastLightboxFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
    const lightbox = $("#previewLightbox");
    const image = $("#lightboxImage");
    lightbox.classList.remove("is-tall");
    image.onload = syncLightboxShape;
    image.src = safeSource;
    image.alt = work.coverAlt || `${work.title} 作品预览`;
    $("#lightboxType").textContent = formatLabel(work);
    $("#lightboxTitle").textContent = work.title || "作品预览";
    $("#lightboxSubtitle").textContent = work.subtitle || work.role || categoryLabel(work);
    if (image.complete && image.naturalWidth > 0) syncLightboxShape();
    lightbox.classList.add("is-open");
    lightbox.setAttribute("aria-hidden", "false");
    window.setTimeout(() => $("#lightboxClose").focus(), 40);
  }

  function closeLightbox(options = {}) {
    const lightbox = $("#previewLightbox");
    if (!lightbox || !lightbox.classList.contains("is-open")) return;
    state.lightboxOpen = false;
    lightbox.classList.remove("is-open", "is-tall");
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
    const dialog = $(".lightbox-dialog", lightbox);
    const focusable = $$(
      'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      dialog,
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

  function fadeAndOpenWork(trigger, workId) {
    const work = state.works.find((item) => item.id === workId);
    if (!work) return;
    const container =
      trigger.closest(".work-entry") ||
      trigger.closest(".hero-art") ||
      trigger.closest(".about-figure") ||
      document;
    const imageLink = container.querySelector?.(".work-image-link");
    const fadingLinks = [trigger, imageLink].filter(
      (element, index, array) =>
        element instanceof HTMLElement &&
        element.classList.contains("work-image-link") &&
        array.indexOf(element) === index,
    );

    fadingLinks.forEach((element) => element.classList.add("is-fading"));
    window.clearTimeout(state.openingTimer);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    state.openingTimer = window.setTimeout(
      () => {
        fadingLinks.forEach((element) => element.classList.remove("is-fading"));
        openModal(work);
      },
      reducedMotion ? 0 : 160,
    );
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

    document.addEventListener("click", (event) => {
      if (event.defaultPrevented) return;
      const trigger = event.target.closest("[data-work-id]");
      if (!trigger || trigger.closest("#workModal")) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      fadeAndOpenWork(trigger, trigger.dataset.workId);
    });

    document.addEventListener("pointerover", (event) => {
      const trigger = event.target.closest("[data-work-id]");
      if (!trigger || trigger.contains(event.relatedTarget)) return;
      schedulePreviewPreload(trigger);
    });

    document.addEventListener("focusin", (event) => {
      const trigger = event.target.closest("[data-work-id]");
      if (trigger) schedulePreviewPreload(trigger, 0);
    });

    document.addEventListener(
      "pointerdown",
      (event) => {
        const trigger = event.target.closest("[data-work-id]");
        if (trigger) schedulePreviewPreload(trigger, 0);
      },
      { passive: true },
    );

    $("#modalClose").addEventListener("click", closeModal);
    $$("[data-modal-close]").forEach((element) => element.addEventListener("click", closeModal));
    $("#lightboxClose").addEventListener("click", () => closeLightbox());
    $$("[data-lightbox-close]").forEach((element) => element.addEventListener("click", () => closeLightbox()));
    $(".modal-dialog").addEventListener("keydown", trapModalFocus);
    $(".lightbox-dialog").addEventListener("keydown", trapLightboxFocus);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if ($("#previewLightbox").classList.contains("is-open")) {
        closeLightbox();
      } else if ($("#workModal").classList.contains("is-open")) {
        closeModal();
      }
    });

    window.addEventListener("popstate", () => {
      const workId = new URLSearchParams(window.location.search).get("work");
      if (!workId) {
        closeModal();
        return;
      }
      const work = state.works.find((item) => item.id === workId);
      if (work) openModal(work, { skipUrl: true });
      else closeModal();
    });

    $("#copyEmail").addEventListener("click", async () => {
      const email = $("#copyEmail").dataset.email || state.data?.site?.email || "";
      const copied = await copyText(email);
      const status = $("#copyStatus");
      status.textContent = copied ? "邮箱已复制" : `邮箱：${email}`;
      showToast(copied ? "邮箱已复制" : "复制失败");
      window.setTimeout(() => {
        if (status.textContent === "邮箱已复制") status.textContent = "";
      }, 2400);
    });
  }

  async function init() {
    bindEvents();
    try {
      const data = await loadPortfolio();
      state.data = data;
      state.works = data.works;
      applySite(data.site || {});
      renderHero();
      renderAboutFigure();
      updateFilterCounts();
      renderWorks();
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
