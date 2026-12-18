import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import {
  clampEmbedHeight,
  serializeLinkLine,
  type LinkDisplayMode,
} from './linkCardModel';
import {
  buildLocalFallbackPreview,
  fetchClientLinkPreview,
  getCachedLinkPreview,
  type ClientLinkPreview,
} from './linkPreviewClient';

export const setRawLinkCardEditLineEffect = StateEffect.define<number | null>();

export const rawLinkCardEditLineField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRawLinkCardEditLineEffect)) {
        return effect.value;
      }
    }
    if (value === null) return null;
    if (tr.selection) {
      const selLine = tr.state.doc.lineAt(tr.selection.main.head).number;
      if (selLine !== value) return null;
    }
    return value <= tr.state.doc.lines ? value : null;
  },
});

interface LinkCardController {
  view: EditorView;
  url: string;
  mode: 'bookmark' | 'embed';
  embedHeight: number;
  destroy: () => void;
}

const linkCardControllers = new WeakMap<HTMLElement, LinkCardController>();

const GLOBE_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';

const EXT_LINK_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';

const RELOAD_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';

const CODE_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>';

const TRASH_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

function formatDisplayUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '');
    const path = u.pathname === '/' ? '' : u.pathname;
    const compact = `${host}${path}`;
    return compact.length > 68 ? `${compact.slice(0, 65)}…` : compact;
  } catch {
    return rawUrl;
  }
}

export class InlineLinkCardWidget extends WidgetType {
  constructor(
    private readonly mode: 'bookmark' | 'embed',
    private readonly title: string,
    private readonly url: string,
    private readonly embedHeight: number,
    private readonly from: number
  ) {
    super();
  }

  eq(other: InlineLinkCardWidget): boolean {
    return (
      other.mode === this.mode &&
      other.title === this.title &&
      other.url === this.url &&
      other.embedHeight === this.embedHeight
    );
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = linkCardControllers.get(dom);
    if (
      !ctrl ||
      ctrl.url !== this.url ||
      ctrl.mode !== this.mode ||
      ctrl.embedHeight !== this.embedHeight
    ) {
      return false;
    }
    ctrl.view = view;
    return true;
  }

  private resolveCurrentLine(view: EditorView, dom: HTMLElement, url: string) {
    try {
      const pos = view.posAtDOM(dom);
      const line = view.state.doc.lineAt(Math.max(0, Math.min(pos, view.state.doc.length)));
      if (line.text.includes(url)) return line;
    } catch {
      // Fallback below
    }
    const safePos = Math.max(0, Math.min(this.from, view.state.doc.length));
    const atFrom = view.state.doc.lineAt(safePos);
    if (atFrom.text.includes(url)) return atFrom;

    const doc = view.state.doc;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (line.text.includes(url)) return line;
    }
    return atFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-md-linkcard-widget';
    wrap.contentEditable = 'false';
    wrap.tabIndex = 0;

    let disposed = false;
    let currentView = view;
    let currentMeta: ClientLinkPreview =
      getCachedLinkPreview(this.url) ?? buildLocalFallbackPreview(this.url);
    let isLoadingMeta = !getCachedLinkPreview(this.url);
    let forceIframeLoad = false;
    let liveHeight = clampEmbedHeight(this.embedHeight);

    const getResolvedTitle = (): string => {
      if (currentMeta.title && currentMeta.title !== currentMeta.hostname) {
        return currentMeta.title;
      }
      return this.title || currentMeta.title;
    };

    const switchMode = (nextMode: LinkDisplayMode, nextHeight?: number) => {
      const line = this.resolveCurrentLine(currentView, wrap, this.url);
      const serialized = serializeLinkLine(
        nextMode,
        this.url,
        getResolvedTitle(),
        nextHeight ?? liveHeight
      );
      currentView.dispatch({
        changes: { from: line.from, to: line.to, insert: serialized },
        selection: { anchor: line.from + serialized.length },
      });
      try {
        currentView.contentDOM.focus({ preventScroll: true });
      } catch {
        currentView.focus();
      }
    };

    const enterRawSource = () => {
      const line = this.resolveCurrentLine(currentView, wrap, this.url);
      currentView.dispatch({
        selection: { anchor: line.from },
        effects: setRawLinkCardEditLineEffect.of(line.number),
      });
      currentView.focus();
    };

    const deleteLine = () => {
      const line = this.resolveCurrentLine(currentView, wrap, this.url);
      const doc = currentView.state.doc;
      let delFrom = line.from;
      let delTo = line.to;
      if (line.number < doc.lines) {
        delTo = Math.min(doc.length, line.to + 1);
      } else if (line.number > 1) {
        delFrom = Math.max(0, line.from - 1);
      }
      currentView.dispatch({
        changes: { from: delFrom, to: delTo, insert: '' },
        selection: { anchor: delFrom },
      });
      currentView.focus();
    };

    const openExternal = () => {
      window.open(this.url, '_blank', 'noopener,noreferrer');
    };

    const buildModeSwitcher = (compact: boolean): HTMLElement => {
      const group = document.createElement('div');
      group.className = 'cm-md-linkcard-mode-group';

      const modes: Array<{ id: LinkDisplayMode; label: string; title: string }> = [
        { id: 'url', label: '纯链接', title: '切换为纯 URL 链接' },
        { id: 'bookmark', label: '书签', title: '切换为书签卡片' },
        { id: 'embed', label: '网页', title: '在文档内嵌入加载网页' },
      ];

      for (const item of modes) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cm-md-linkcard-mode-btn${item.id === this.mode ? ' is-active' : ''}`;
        btn.textContent = item.label;
        btn.title = item.title;
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (item.id !== this.mode) {
            switchMode(item.id);
          }
        });
        group.appendChild(btn);
      }

      if (!compact) {
        const sep = document.createElement('span');
        sep.className = 'cm-md-linkcard-sep';
        group.appendChild(sep);
      }

      const makeIconBtn = (
        svg: string,
        title: string,
        onClick: () => void,
        danger = false
      ) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `cm-md-linkcard-icon-btn${danger ? ' is-danger' : ''}`;
        b.title = title;
        b.setAttribute('aria-label', title);
        b.innerHTML = svg;
        b.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        b.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        });
        return b;
      };

      group.appendChild(makeIconBtn(EXT_LINK_SVG, '在新标签页打开', openExternal));
      group.appendChild(makeIconBtn(CODE_SVG, '编辑 Markdown 源码', enterRawSource));
      group.appendChild(makeIconBtn(TRASH_SVG, '删除链接块', deleteLine, true));
      return group;
    };

    const buildFaviconEl = (meta: ClientLinkPreview): HTMLElement => {
      const slot = document.createElement('span');
      slot.className = 'cm-md-linkcard-favicon';
      if (meta.favicon) {
        const img = document.createElement('img');
        img.src = meta.favicon;
        img.alt = '';
        img.width = 16;
        img.height = 16;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => {
          slot.innerHTML = GLOBE_SVG;
        });
        slot.appendChild(img);
      } else {
        slot.innerHTML = GLOBE_SVG;
      }
      return slot;
    };

    const renderBookmarkCard = () => {
      wrap.innerHTML = '';

      const card = document.createElement('div');
      card.className = `cm-md-bookmark-card${isLoadingMeta ? ' is-loading' : ''}`;
      card.setAttribute('role', 'link');
      card.setAttribute('aria-label', `${getResolvedTitle()} - ${this.url}`);

      card.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button')) return;
        e.preventDefault();
        e.stopPropagation();
        openExternal();
      });

      // Floating hover toolbar (top-right)
      const toolbar = document.createElement('div');
      toolbar.className = 'cm-md-bookmark-toolbar';
      toolbar.appendChild(buildModeSwitcher(false));
      card.appendChild(toolbar);

      // Left body column
      const body = document.createElement('div');
      body.className = 'cm-md-bookmark-body';

      const titleEl = document.createElement('div');
      titleEl.className = 'cm-md-bookmark-title';
      titleEl.textContent = getResolvedTitle();
      body.appendChild(titleEl);

      if (currentMeta.description) {
        const descEl = document.createElement('div');
        descEl.className = 'cm-md-bookmark-desc';
        descEl.textContent = currentMeta.description;
        body.appendChild(descEl);
      } else if (isLoadingMeta) {
        const skel = document.createElement('div');
        skel.className = 'cm-md-bookmark-skeleton';
        body.appendChild(skel);
      }

      const footer = document.createElement('div');
      footer.className = 'cm-md-bookmark-footer';
      footer.appendChild(buildFaviconEl(currentMeta));

      const siteEl = document.createElement('span');
      siteEl.className = 'cm-md-bookmark-site';
      siteEl.textContent = currentMeta.siteName || currentMeta.hostname;
      footer.appendChild(siteEl);

      const dot = document.createElement('span');
      dot.className = 'cm-md-bookmark-dot';
      dot.textContent = '·';
      footer.appendChild(dot);

      const urlEl = document.createElement('span');
      urlEl.className = 'cm-md-bookmark-url';
      urlEl.textContent = formatDisplayUrl(this.url);
      footer.appendChild(urlEl);

      body.appendChild(footer);
      card.appendChild(body);

      // Optional right cover image
      if (currentMeta.image) {
        const coverWrap = document.createElement('div');
        coverWrap.className = 'cm-md-bookmark-cover';
        const img = document.createElement('img');
        img.src = currentMeta.image;
        img.alt = getResolvedTitle();
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => {
          coverWrap.remove();
        });
        coverWrap.appendChild(img);
        card.appendChild(coverWrap);
      }

      wrap.appendChild(card);
    };

    const renderEmbedCard = () => {
      wrap.innerHTML = '';

      const card = document.createElement('div');
      card.className = 'cm-md-embed-card';

      // Browser-like header bar
      const header = document.createElement('div');
      header.className = 'cm-md-embed-header';

      const leftInfo = document.createElement('div');
      leftInfo.className = 'cm-md-embed-identity';
      leftInfo.appendChild(buildFaviconEl(currentMeta));

      const titleSpan = document.createElement('span');
      titleSpan.className = 'cm-md-embed-title';
      titleSpan.textContent = getResolvedTitle();
      titleSpan.title = `${getResolvedTitle()} (${this.url})`;
      leftInfo.appendChild(titleSpan);

      const hostBadge = document.createElement('span');
      hostBadge.className = 'cm-md-embed-host';
      hostBadge.textContent = currentMeta.hostname.replace(/^www\./, '');
      leftInfo.appendChild(hostBadge);

      header.appendChild(leftInfo);

      const controls = document.createElement('div');
      controls.className = 'cm-md-embed-controls';

      let iframeEl: HTMLIFrameElement | null = null;
      const reloadBtn = document.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'cm-md-linkcard-icon-btn';
      reloadBtn.title = '重新加载页面';
      reloadBtn.setAttribute('aria-label', '重新加载页面');
      reloadBtn.innerHTML = RELOAD_SVG;
      reloadBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      reloadBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (iframeEl) {
          const src = iframeEl.src;
          iframeEl.src = 'about:blank';
          requestAnimationFrame(() => {
            if (iframeEl) iframeEl.src = src;
          });
        } else {
          forceIframeLoad = true;
          renderEmbedCard();
        }
      });

      controls.appendChild(reloadBtn);
      controls.appendChild(buildModeSwitcher(false));
      header.appendChild(controls);
      card.appendChild(header);

      // Stage area
      const stage = document.createElement('div');
      stage.className = 'cm-md-embed-stage';
      stage.style.height = `${liveHeight}px`;

      const canAttemptIframe = currentMeta.embeddable || forceIframeLoad;

      if (canAttemptIframe) {
        const loader = document.createElement('div');
        loader.className = 'cm-md-embed-loader';
        loader.textContent = `正在加载 ${currentMeta.hostname.replace(/^www\./, '')}…`;
        stage.appendChild(loader);

        const iframe = document.createElement('iframe');
        iframe.className = 'cm-md-embed-iframe';
        iframe.src = currentMeta.embedUrl || this.url;
        iframe.title = getResolvedTitle();
        iframe.loading = 'lazy';
        iframe.referrerPolicy = 'no-referrer';
        iframe.setAttribute(
          'sandbox',
          'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation'
        );
        iframe.setAttribute('allow', 'fullscreen; clipboard-read; clipboard-write; autoplay');
        iframe.addEventListener('load', () => {
          loader.style.opacity = '0';
          setTimeout(() => loader.remove(), 220);
        });
        iframeEl = iframe;
        stage.appendChild(iframe);
      } else {
        // Honest, clean Notion-style fallback when target forbids X-Frame-Options / CSP framing
        const blocked = document.createElement('div');
        blocked.className = 'cm-md-embed-blocked';

        const iconRow = document.createElement('div');
        iconRow.className = 'cm-md-embed-blocked-head';
        iconRow.appendChild(buildFaviconEl(currentMeta));
        const nameEl = document.createElement('span');
        nameEl.className = 'cm-md-embed-blocked-title';
        nameEl.textContent = getResolvedTitle();
        iconRow.appendChild(nameEl);
        blocked.appendChild(iconRow);

        const reasonEl = document.createElement('p');
        reasonEl.className = 'cm-md-embed-blocked-desc';
        reasonEl.textContent =
          currentMeta.embedBlockedReason ||
          '该网页设置了安全响应头限制第三方内嵌预览，建议转为书签卡片或在新标签页打开。';
        blocked.appendChild(reasonEl);

        const btnRow = document.createElement('div');
        btnRow.className = 'cm-md-embed-blocked-actions';

        const toBookmarkBtn = document.createElement('button');
        toBookmarkBtn.type = 'button';
        toBookmarkBtn.className = 'cm-md-embed-action-primary';
        toBookmarkBtn.textContent = '转为书签卡片';
        toBookmarkBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        toBookmarkBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          switchMode('bookmark');
        });

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'cm-md-embed-action-secondary';
        openBtn.textContent = '在新标签页打开';
        openBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        openBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openExternal();
        });

        const forceBtn = document.createElement('button');
        forceBtn.type = 'button';
        forceBtn.className = 'cm-md-embed-action-ghost';
        forceBtn.textContent = '仍尝试加载';
        forceBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        forceBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          forceIframeLoad = true;
          renderEmbedCard();
        });

        btnRow.appendChild(toBookmarkBtn);
        btnRow.appendChild(openBtn);
        btnRow.appendChild(forceBtn);
        blocked.appendChild(btnRow);
        stage.appendChild(blocked);
      }

      card.appendChild(stage);

      // Bottom vertical resize handle
      const resizeHandle = document.createElement('div');
      resizeHandle.className = 'cm-md-embed-resize-handle';
      resizeHandle.title = '上下拖拽调整内嵌页面高度';
      resizeHandle.innerHTML = '<span class="cm-md-embed-resize-grip"></span>';

      resizeHandle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startY = e.clientY;
        const startHeight = liveHeight;

        // Shield prevents the iframe from swallowing pointer moves during drag
        const shield = document.createElement('div');
        shield.style.cssText = 'position:fixed;inset:0;z-index:9999;cursor:ns-resize;';
        document.body.appendChild(shield);

        const onMove = (ev: MouseEvent) => {
          liveHeight = clampEmbedHeight(startHeight + (ev.clientY - startY));
          stage.style.height = `${liveHeight}px`;
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          shield.remove();
          if (liveHeight !== this.embedHeight) {
            switchMode('embed', liveHeight);
          }
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      card.appendChild(resizeHandle);
      wrap.appendChild(card);
    };

    const renderCurrent = () => {
      if (disposed) return;
      if (this.mode === 'embed') {
        renderEmbedCard();
      } else {
        renderBookmarkCard();
      }
    };

    renderCurrent();

    if (isLoadingMeta) {
      void fetchClientLinkPreview(this.url).then((meta) => {
        if (disposed) return;
        currentMeta = meta;
        isLoadingMeta = false;
        renderCurrent();
      });
    }

    linkCardControllers.set(wrap, {
      view,
      url: this.url,
      mode: this.mode,
      embedHeight: this.embedHeight,
      destroy: () => {
        disposed = true;
      },
    });

    return wrap;
  }

  destroy(dom: HTMLElement): void {
    const ctrl = linkCardControllers.get(dom);
    if (ctrl) {
      ctrl.destroy();
      linkCardControllers.delete(dom);
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}
