const { FOLD_KEY } = require('./heading-fold');
const { createSvgElement } = require('./svg');
const { t } = require('../i18n');

const STORAGE_KEY = 'jdoc:outline-pinned';
const OUTLINE_LEFT_SPACE = 248;
const PAGE_MAX_WIDTHS = { default: 800, wide: 1060 };

function loadPinnedPref(app, defaultPinned = true) {
  try {
    const raw = app?.loadLocalStorage?.(STORAGE_KEY);
    if (raw === '0' || raw === 'false' || raw === false) return false;
    if (raw === '1' || raw === 'true' || raw === true) return true;
  } catch { /* Ignore storage access errors. */ }
  return defaultPinned !== false;
}

function savePinnedPref(app, pinned) {
  try {
    app?.saveLocalStorage?.(STORAGE_KEY, pinned ? '1' : '0');
  } catch { /* Ignore storage quota errors. */ }
}

/**
 * 从 ProseMirror 文档提取当前应展示的 H1–H4 标题。
 * 若某个大标题被折叠，其自身不在 hiddenRanges 内，仍保留显示；被它收起的下级标题位于 hiddenRanges 内，予以过滤。
 */
function extractVisibleHeadings(doc, hiddenRanges = []) {
  if (!doc || typeof doc.descendants !== 'function') return [];
  const headings = [];
  doc.descendants((node, pos) => {
    if (node.type?.name !== 'heading') return true;
    const level = node.attrs?.level || 1;
    if (level < 1 || level > 4) return false;
    const text = (node.textContent || '').trim();
    if (!text) return false;
    for (let i = 0; i < hiddenRanges.length; i++) {
      const [start, end] = hiddenRanges[i];
      if (pos >= start && pos < end) return false;
    }
    headings.push({ pos, level, text });
    return false;
  });
  return headings;
}

/** 飞书风格文档左上角目录栏，支持常开/收缩切换、hover 展开、页面宽度自适应及折叠联动。 */
class DocumentOutline {
  constructor(surface) {
    this.surface = surface;
    this.userPinned = loadPinnedPref(surface.app, surface.plugin?.data?.defaultOutlinePinned);
    this.tooNarrow = false;
    this.effectivePinned = this.userPinned;
    this.hoverOpen = false;
    this.closeTimer = 0;
    this.rafActive = 0;
    this.rafRefresh = 0;
    this.anchorRaf = 0;
    this.scrollAnchor = null;
    this.anchorTransitionCleanup = null;
    this.lastSignature = '';
    this.items = [];
    this.itemEls = [];
    this.headingEls = [];
    this.activeIndex = 0;
    this.scrollLockUntil = 0;

    this.el = surface.root.createDiv({
      cls: 'fe-rich-outline',
      attr: { role: 'navigation' },
    });
    this.rail = this.el.createDiv({
      cls: 'fe-rich-outline-rail',
      attr: { 'aria-label': t('展开目录', 'Expand outline') },
    });
    for (const widthCls of ['is-w1', 'is-w2', 'is-w3', 'is-w2']) {
      this.rail.createSpan({ cls: `fe-rich-outline-bar ${widthCls}` });
    }
    this.rail.addEventListener('mousedown', event => event.preventDefault());
    this.rail.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      this.clearCloseTimer();
      this.hoverOpen = false;
      this.userPinned = true;
      savePinnedPref(this.surface.app, true);
      this.updateLayout();
    });

    this.panel = this.el.createDiv({ cls: 'fe-rich-outline-panel' });
    const header = this.panel.createDiv({ cls: 'fe-rich-outline-header' });
    this.toggleBtn = header.createEl('button', {
      cls: 'fe-rich-outline-toggle clickable-icon',
      attr: { type: 'button' },
    });
    this.toggleBtn.addEventListener('mousedown', event => event.preventDefault());
    this.toggleBtn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      this.userPinned = !this.userPinned;
      savePinnedPref(this.surface.app, this.userPinned);
      if (!this.userPinned) this.hoverOpen = false;
      this.updateLayout();
    });

    this.listEl = this.panel.createDiv({ cls: 'fe-rich-outline-list' });
    const doc = surface.root?.ownerDocument || document;
    this.tooltipEl = doc.createElement('div');
    this.tooltipEl.className = 'fe-rich-outline-tooltip';
    this.tooltipEl.setAttribute('role', 'tooltip');
    doc.body?.appendChild(this.tooltipEl);

    this.onUserScrollInput = () => {
      this.scrollLockUntil = 0;
      this.cancelScrollAnchor();
    };
    for (const evt of ['wheel', 'pointerdown', 'touchstart']) {
      surface.scroller?.addEventListener?.(evt, this.onUserScrollInput, { passive: true });
    }
    this.onListScroll = () => this.hideTooltip();
    this.listEl.addEventListener('scroll', this.onListScroll, { passive: true });

    const onEnter = () => {
      if (this.tooNarrow) return;
      this.clearCloseTimer();
      if (!this.effectivePinned && !this.hoverOpen) {
        this.hoverOpen = true;
        this.syncClasses();
      }
    };
    const onLeave = () => {
      if (this.effectivePinned || this.tooNarrow) return;
      this.clearCloseTimer();
      this.closeTimer = window.setTimeout(() => {
        this.closeTimer = 0;
        this.hoverOpen = false;
        this.hideTooltip();
        this.syncClasses();
      }, 140);
    };
    this.rail.addEventListener('mouseenter', onEnter);
    this.rail.addEventListener('mouseleave', onLeave);
    this.panel.addEventListener('mouseenter', onEnter);
    this.panel.addEventListener('mouseleave', onLeave);

    this.updateLayout();
    this.refresh();
  }

  clearCloseTimer() {
    if (this.closeTimer) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = 0;
    }
  }

  cancelScrollAnchor() {
    if (this.anchorRaf) {
      window.cancelAnimationFrame(this.anchorRaf);
      this.anchorRaf = 0;
    }
    if (this.anchorTransitionCleanup) {
      this.anchorTransitionCleanup();
      this.anchorTransitionCleanup = null;
    }
    this.scrollAnchor = null;
  }

  captureScrollAnchor() {
    const scroller = this.surface.scroller;
    const prose = this.surface.editor?.view?.dom;
    if (!scroller || !prose || (scroller.scrollTop || 0) <= 0) return null;
    const scrollerRect = scroller.getBoundingClientRect?.();
    if (!scrollerRect) return null;
    const children = prose.children;
    if (!children?.length) return null;
    const viewportBottom = scrollerRect.bottom > scrollerRect.top
      ? scrollerRect.bottom
      : scrollerRect.top + (scroller.clientHeight || 800);
    let fallback = null;
    for (let i = 0; i < children.length; i += 1) {
      const el = children[i];
      const rect = el.getBoundingClientRect?.();
      if (!rect || (rect.height <= 0 && rect.bottom <= rect.top)) continue;
      if (rect.top >= scrollerRect.top - 4 && rect.top < viewportBottom) {
        return { el, offsetTop: rect.top - scrollerRect.top };
      }
      if (!fallback && rect.bottom > scrollerRect.top + 1) {
        fallback = { el, offsetTop: rect.top - scrollerRect.top };
      }
    }
    return fallback;
  }

  startScrollAnchor(anchor) {
    this.cancelScrollAnchor();
    const scroller = this.surface.scroller;
    if (!anchor?.el || !scroller) return;
    this.scrollAnchor = anchor;
    const adjust = () => {
      if (this.scrollAnchor !== anchor) return false;
      if (!anchor.el.isConnected) {
        this.cancelScrollAnchor();
        return false;
      }
      const scrollerRect = scroller.getBoundingClientRect?.();
      const elRect = anchor.el.getBoundingClientRect?.();
      if (!scrollerRect || !elRect) {
        this.cancelScrollAnchor();
        return false;
      }
      const delta = (elRect.top - scrollerRect.top) - anchor.offsetTop;
      if (Math.abs(delta) > 0.5) {
        scroller.scrollTop = Math.max(0, (scroller.scrollTop || 0) + delta);
      }
      return true;
    };
    if (!adjust()) return;
    const onTransitionEnd = event => {
      if (event.target !== scroller || (event.propertyName && event.propertyName !== 'padding-left')) return;
      adjust();
      this.cancelScrollAnchor();
    };
    scroller.addEventListener?.('transitionend', onTransitionEnd);
    this.anchorTransitionCleanup = () => scroller.removeEventListener?.('transitionend', onTransitionEnd);
    const nowFn = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const deadline = nowFn() + 320;
    const scheduleNext = () => {
      if (this.scrollAnchor !== anchor) return;
      let sync = true;
      let ranSync = false;
      const rafId = window.requestAnimationFrame(() => {
        this.anchorRaf = 0;
        if (sync) ranSync = true;
        if (!adjust()) return;
        if (!ranSync && nowFn() < deadline && this.scrollAnchor === anchor) {
          scheduleNext();
        } else if (ranSync || nowFn() >= deadline) {
          this.cancelScrollAnchor();
        }
      });
      sync = false;
      if (!ranSync && this.scrollAnchor === anchor) {
        this.anchorRaf = rafId;
      }
    };
    scheduleNext();
  }

  updateLayout() {
    const root = this.surface.root;
    const width = root.clientWidth || root.getBoundingClientRect?.().width || 0;
    const pageWidth = root.dataset?.pageWidth || 'default';
    const docMaxWidth = PAGE_MAX_WIDTHS[pageWidth];
    const naturalLeftSpace = docMaxWidth ? Math.max(56, (width - docMaxWidth) / 2) : 56;
    const wasTooNarrow = this.tooNarrow;
    const wasEffectivePinned = this.effectivePinned;
    this.tooNarrow = width > 0 && naturalLeftSpace < OUTLINE_LEFT_SPACE;
    if (this.tooNarrow && !wasTooNarrow) {
      this.hoverOpen = false;
      this.clearCloseTimer();
      this.hideTooltip();
    }
    this.effectivePinned = this.userPinned;
    if (this.effectivePinned) {
      this.clearCloseTimer();
      this.hoverOpen = false;
    }
    if (wasEffectivePinned !== this.effectivePinned) {
      this.surface.blockControls?.hide?.();
    }

    if (this.toggleBtn) {
      const paths = this.effectivePinned
        ? [['path', { d: 'M9.5 4L5.5 8l4 4' }], ['path', { d: 'M13 4L9 8l4 4' }]]
        : [['path', { d: 'M6.5 4l4 4-4 4' }], ['path', { d: 'M3 4l4 4-4 4' }]];
      this.toggleBtn.textContent = '';
      this.toggleBtn.appendChild(createSvgElement(this.toggleBtn.ownerDocument, {
        viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor',
        'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
      }, paths));
      const label = this.effectivePinned ? t('收起目录', 'Collapse outline') : t('固定目录', 'Pin outline');
      this.toggleBtn.setAttribute('title', label);
      this.toggleBtn.setAttribute('aria-label', label);
      this.toggleBtn.setAttribute('aria-expanded', String(this.effectivePinned));
    }

    const anchor = wasEffectivePinned !== this.effectivePinned ? this.captureScrollAnchor() : null;
    this.syncClasses();
    if (anchor) this.startScrollAnchor(anchor);
  }

  syncClasses() {
    const root = this.surface.root;
    root.classList?.toggle('has-outline-pinned', this.effectivePinned);
    this.el.classList?.toggle('is-pinned', this.effectivePinned);
    this.el.classList?.toggle('is-collapsed', !this.effectivePinned);
    this.el.classList?.toggle('is-narrow', this.tooNarrow);
    this.el.classList?.toggle('is-hover-open', !this.effectivePinned && !this.tooNarrow && this.hoverOpen);
  }

  scheduleRefresh() {
    if (this.rafRefresh) return;
    this.rafRefresh = window.requestAnimationFrame(() => {
      this.rafRefresh = 0;
      this.refresh();
    });
  }

  refresh() {
    const editor = this.surface.editor;
    if (!editor || editor.isDestroyed) return;
    const hiddenRanges = FOLD_KEY.getState(editor.state)?.hiddenRanges || [];
    const headings = extractVisibleHeadings(editor.state.doc, hiddenRanges);
    const title = this.surface.view?.file?.basename || '无标题';
    const signature = `${title}\n${headings.map(h => `${h.level}:${h.text}`).join('\n')}`;
    if (signature === this.lastSignature) {
      this.items = headings;
      this.scheduleActiveUpdate();
      return;
    }
    this.lastSignature = signature;
    this.items = headings;
    this.itemEls = [];
    this.headingEls = [];
    this.activeIndex = -1;
    this.listEl.empty();

    const bindTooltip = (el, text) => {
      el.addEventListener('mouseenter', () => this.showTooltip(el, text));
      el.addEventListener('mouseleave', () => this.hideTooltip());
      el.addEventListener('mousedown', event => {
        event.preventDefault();
        this.hideTooltip();
      });
    };

    const titleBtn = this.listEl.createEl('button', {
      cls: 'fe-rich-outline-item is-title',
      text: title,
      attr: { type: 'button' },
    });
    bindTooltip(titleBtn, title);
    titleBtn.addEventListener('click', () => {
      this.scrollLockUntil = performance.now() + 450;
      this.surface.scroller?.scrollTo?.({ top: 0, behavior: 'smooth' });
      this.setActiveIndex(0);
    });
    this.itemEls.push(titleBtn);

    const minLevel = headings.length ? Math.min(...headings.map(h => h.level)) : 1;
    headings.forEach((heading, idx) => {
      const depth = Math.min(3, Math.max(0, heading.level - minLevel));
      const itemIndex = idx + 1;
      const btn = this.listEl.createEl('button', {
        cls: 'fe-rich-outline-item',
        text: heading.text,
        attr: { type: 'button', 'data-depth': String(depth) },
      });
      bindTooltip(btn, heading.text);
      btn.addEventListener('click', () => {
        const current = this.items[idx];
        if (current) this.scrollToHeading(current.pos, itemIndex);
      });
      this.itemEls.push(btn);
    });

    this.updateActive();
  }

  resolveHeadingElement(pos) {
    const editor = this.surface.editor;
    const view = editor?.view;
    if (!view) return null;
    let dom = view.nodeDOM?.(pos);
    if (!dom || dom.nodeType !== 1) {
      const maxPos = editor.state?.doc?.content?.size ?? pos;
      dom = view.domAtPos?.(Math.min(pos + 1, maxPos))?.node || null;
    }
    if (dom && dom.nodeType === 3) dom = dom.parentElement;
    return dom?.closest?.('h1,h2,h3,h4') || dom;
  }

  scrollToHeading(pos, itemIndex) {
    const el = this.resolveHeadingElement(pos);
    const scroller = this.surface.scroller;
    if (el && scroller) {
      this.scrollLockUntil = performance.now() + 450;
      const targetTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 24;
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
    this.setActiveIndex(itemIndex);
  }

  showTooltip(btn, text) {
    if (!this.tooltipEl || !btn || !text) return;
    if (btn.scrollWidth <= btn.clientWidth + 1) {
      this.hideTooltip();
      return;
    }
    this.tooltipEl.textContent = text;
    this.tooltipEl.classList.add('is-visible');
    const btnRect = btn.getBoundingClientRect();
    const panelRect = this.panel?.getBoundingClientRect?.() || btnRect;
    const tipRect = this.tooltipEl.getBoundingClientRect();
    const left = Math.min(window.innerWidth - tipRect.width - 12, Math.round(panelRect.right + 10));
    const itemCenterY = btnRect.top + btnRect.height / 2;
    const rawTop = itemCenterY - tipRect.height / 2;
    const top = Math.max(8, Math.min(window.innerHeight - tipRect.height - 8, Math.round(rawTop)));
    const arrowTop = Math.max(12, Math.min(tipRect.height - 12, Math.round(itemCenterY - top)));
    this.tooltipEl.style.left = `${left}px`;
    this.tooltipEl.style.top = `${top}px`;
    this.tooltipEl.style.setProperty('--fe-tip-arrow-top', `${arrowTop}px`);
  }

  hideTooltip() {
    this.tooltipEl?.classList?.remove('is-visible');
  }

  getHeadingElement(index) {
    const cached = this.headingEls[index];
    if (cached && cached.isConnected !== false) return cached;
    const heading = this.items[index];
    const resolved = heading ? this.resolveHeadingElement(heading.pos) : null;
    this.headingEls[index] = resolved;
    return resolved;
  }

  setActiveIndex(index) {
    if (this.activeIndex === index) return;
    if (this.activeIndex >= 0) this.itemEls[this.activeIndex]?.classList?.remove('is-active');
    this.activeIndex = index;
    this.itemEls[index]?.classList?.add('is-active');
  }

  ensureActiveVisible(index) {
    const list = this.listEl;
    const activeEl = this.itemEls[index];
    if (!list || !activeEl || list.scrollHeight <= list.clientHeight) return;
    const itemTop = activeEl.offsetTop;
    const itemBottom = itemTop + activeEl.offsetHeight;
    const viewTop = list.scrollTop;
    const viewBottom = viewTop + list.clientHeight;
    const pad = Math.min(36, Math.floor(list.clientHeight * 0.15));
    if (itemTop < viewTop + pad) {
      list.scrollTop = Math.max(0, itemTop - pad);
    } else if (itemBottom > viewBottom - pad) {
      list.scrollTop = Math.min(list.scrollHeight - list.clientHeight, itemBottom - list.clientHeight + pad);
    }
  }

  scheduleActiveUpdate() {
    if (this.rafActive) return;
    this.rafActive = window.requestAnimationFrame(() => {
      this.rafActive = 0;
      this.updateActive();
    });
  }

  updateActive() {
    if (this.scrollLockUntil && performance.now() < this.scrollLockUntil) return;
    const scroller = this.surface.scroller;
    if (!scroller || !this.itemEls.length) return;
    if (scroller.scrollTop <= 16 || !this.items.length) {
      this.setActiveIndex(0);
      this.ensureActiveVisible(0);
      return;
    }
    if (scroller.scrollHeight > scroller.clientHeight + 8 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8) {
      const last = this.itemEls.length - 1;
      this.setActiveIndex(last);
      this.ensureActiveVisible(last);
      return;
    }
    const scrollerRect = scroller.getBoundingClientRect();
    const viewTop = scrollerRect.top;
    const viewBottom = Number.isFinite(scrollerRect.bottom) ? scrollerRect.bottom : viewTop + (scroller.clientHeight || 600);
    const contentBottom = viewTop + Math.max(scroller.scrollHeight - scroller.scrollTop, viewBottom - viewTop);
    const topCache = new Map();
    const readTop = idx => {
      if (topCache.has(idx)) return topCache.get(idx);
      const el = this.getHeadingElement(idx);
      const val = el ? el.getBoundingClientRect().top : null;
      topCache.set(idx, val);
      return val;
    };
    let lo = 0;
    let hi = this.items.length - 1;
    let firstIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let probe = mid;
      let top = readTop(probe);
      while (top === null && probe > lo) top = readTop(--probe);
      if (top === null) {
        lo = mid + 1;
        continue;
      }
      if (top <= viewTop) {
        firstIdx = probe;
        lo = Math.max(mid, probe) + 1;
      } else {
        hi = probe - 1;
      }
    }
    const windowHeadings = [];
    for (let i = Math.max(0, firstIdx); i < this.items.length; i++) {
      const t = readTop(i);
      if (t === null) continue;
      windowHeadings.push({ index: i, top: t });
      if (t >= viewBottom) break;
    }
    let bestIndex = -1;
    let bestVisible = 0;
    for (let k = 0; k < windowHeadings.length; k++) {
      const start = windowHeadings[k].top;
      if (start >= viewBottom) continue;
      const end = k + 1 < windowHeadings.length ? windowHeadings[k + 1].top : Math.max(contentBottom, start);
      const visible = Math.max(0, Math.min(end, viewBottom) - Math.max(start, viewTop));
      if (visible > bestVisible) {
        bestVisible = visible;
        bestIndex = windowHeadings[k].index;
      }
    }
    const matchedIndex = bestIndex >= 0 ? bestIndex + 1 : 0;
    this.setActiveIndex(matchedIndex);
    this.ensureActiveVisible(matchedIndex);
  }

  destroy() {
    this.clearCloseTimer();
    this.cancelScrollAnchor();
    if (this.rafActive) {
      window.cancelAnimationFrame(this.rafActive);
      this.rafActive = 0;
    }
    if (this.rafRefresh) {
      window.cancelAnimationFrame(this.rafRefresh);
      this.rafRefresh = 0;
    }
    for (const evt of ['wheel', 'pointerdown', 'touchstart']) {
      this.surface.scroller?.removeEventListener?.(evt, this.onUserScrollInput);
    }
    this.listEl?.removeEventListener?.('scroll', this.onListScroll);
    this.tooltipEl?.remove?.();
    this.surface.root?.classList?.remove('has-outline-pinned');
    this.el?.remove?.();
  }
}

module.exports = { DocumentOutline, extractVisibleHeadings, OUTLINE_LEFT_SPACE, PAGE_MAX_WIDTHS };
