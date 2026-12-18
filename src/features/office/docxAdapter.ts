export interface DocxPreviewHandle {
  pageCount: number;
  destroy: () => void;
}

/**
 * Lazily loads `docx-preview` (isolated in `docx-preview-vendor`) and renders
 * a faithful, scrollable inline Word document preview inside `container`.
 */
export async function mountDocxPreviewer(
  container: HTMLElement,
  buffer: ArrayBuffer
): Promise<DocxPreviewHandle> {
  const docxPreview = await import('docx-preview');
  container.innerHTML = '';

  const styleHost = document.createElement('div');
  styleHost.className = 'cm-md-docx-styles';
  const bodyHost = document.createElement('div');
  bodyHost.className = 'cm-md-docx-body';
  container.appendChild(styleHost);
  container.appendChild(bodyHost);

  // Clone slice so JSZip never mutates/detaches the cached ArrayBuffer
  const cloned = buffer.slice(0);

  await docxPreview.renderAsync(cloned, bodyHost, styleHost, {
    className: 'typomark-docx',
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    ignoreFonts: false,
    breakPages: true,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    useBase64URL: true,
    experimental: false,
    trimXmlDeclaration: true,
  });

  const sections = bodyHost.querySelectorAll('section.typomark-docx');
  const pageCount = Math.max(1, sections.length);

  let destroyed = false;
  return {
    pageCount,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      container.innerHTML = '';
    },
  };
}
