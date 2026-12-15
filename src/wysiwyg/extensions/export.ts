import type { WysiwygEditorInstance } from '../types'

export interface ExportOptions {
  /** Filename when triggering a browser download. */
  filename?: string
  /** Document title embedded in HTML / Word exports. */
  title?: string
  /** Trigger an immediate browser file download when `true`. Default `false`. */
  download?: boolean
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function triggerDownload(content: string, filename: string, mime: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Export editor contents as a Markdown string (and optionally download `.md`). */
export function exportAsMarkdown(editor: WysiwygEditorInstance, options: ExportOptions = {}): string {
  const md = editor.getMarkdown()
  if (options.download) {
    triggerDownload(md, options.filename || 'document.md', 'text/markdown;charset=utf-8')
  }
  return md
}

const EXPORT_CSS = [
  'body{font-family:system-ui,-apple-system,sans-serif;line-height:1.65;max-width:740px;margin:2rem auto;padding:0 1rem;color:#111827}',
  'pre{background:#f3f4f6;padding:1rem;border-radius:6px;overflow:auto}',
  'blockquote{border-left:3px solid #d1d5db;margin:1rem 0;padding:.25rem 1rem;color:#4b5563}',
  'table{border-collapse:collapse;width:100%}',
  'th,td{border:1px solid #d1d5db;padding:.5rem .75rem;text-align:left}',
  'img{max-width:100%;height:auto}',
].join('')

/** Export editor contents as a standalone styled HTML document (and optionally download `.html`). */
export function exportAsHtml(editor: WysiwygEditorInstance, options: ExportOptions = {}): string {
  const title = escapeHtml(options.title || 'Document')
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${EXPORT_CSS}</style>
</head>
<body>
${editor.getHtml()}
</body>
</html>`
  if (options.download) {
    triggerDownload(html, options.filename || 'document.html', 'text/html;charset=utf-8')
  }
  return html
}

/**
 * Export editor contents as a Microsoft Word–compatible `.doc` document
 * (HTML+Word XML wrapper, zero external dependencies).
 */
export function exportAsWordDoc(editor: WysiwygEditorInstance, options: ExportOptions = {}): string {
  const title = escapeHtml(options.title || 'Document')
  const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${title}</title></head>
<body>${editor.getHtml()}</body>
</html>`
  if (options.download) {
    triggerDownload(`\uFEFF${docHtml}`, options.filename || 'document.doc', 'application/msword;charset=utf-8')
  }
  return docHtml
}
