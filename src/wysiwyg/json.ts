import type { WysiwygDocument, WysiwygJsonMark, WysiwygJsonNode } from './types'
import { ZERO_WIDTH_ANCHOR } from '../markdown'

const TAG_TO_MARK: Record<string, string> = {
  STRONG: 'bold',
  B: 'bold',
  EM: 'italic',
  I: 'italic',
  U: 'underline',
  S: 'strike',
  DEL: 'strike',
  STRIKE: 'strike',
  CODE: 'code',
  SUB: 'subscript',
  SUP: 'superscript',
}

const MARK_TO_TAG: Record<string, string> = {
  bold: 'strong',
  italic: 'em',
  underline: 'u',
  strike: 's',
  code: 'code',
  subscript: 'sub',
  superscript: 'sup',
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function collectInline(node: Node, marks: WysiwygJsonMark[]): WysiwygJsonNode[] {
  if (node.nodeType === 3) {
    const text = (node.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '')
    if (!text) return []
    return [marks.length > 0 ? { type: 'text', text, marks: marks.slice() } : { type: 'text', text }]
  }
  if (node.nodeType !== 1) return []

  const el = node as HTMLElement
  const tag = el.tagName
  if (tag === 'BR') return [{ type: 'hardBreak' }]
  if (tag === 'IMG') {
    const attrs: Record<string, string> = {}
    const src = el.getAttribute('src')
    const alt = el.getAttribute('alt')
    const title = el.getAttribute('title')
    if (src) attrs.src = src
    if (alt) attrs.alt = alt
    if (title) attrs.title = title
    return [{ type: 'image', attrs }]
  }

  const nextMarks = marks.slice()
  const simpleMark = TAG_TO_MARK[tag]
  if (simpleMark) nextMarks.push({ type: simpleMark })
  else if (tag === 'A' && el.getAttribute('href')) {
    const attrs: Record<string, string> = { href: el.getAttribute('href')! }
    if (el.getAttribute('target')) attrs.target = el.getAttribute('target')!
    nextMarks.push({ type: 'link', attrs })
  }
  else if (tag === 'MARK') {
    const color = el.getAttribute('data-highlight') || el.style.backgroundColor || ''
    nextMarks.push({ type: 'highlight', ...(color ? { attrs: { color } } : {}) })
  }
  else if (tag === 'SPAN') {
    const size = el.getAttribute('data-font-size')
    if (size) nextMarks.push({ type: 'fontSize', attrs: { size: Number(size) } })
    const family = el.getAttribute('data-font-family')
    if (family) nextMarks.push({ type: 'fontFamily', attrs: { family } })
    const color = el.getAttribute('data-color') || el.style.color
    if (color) nextMarks.push({ type: 'color', attrs: { color } })
  }

  const out: WysiwygJsonNode[] = []
  for (const child of Array.from(el.childNodes)) {
    out.push(...collectInline(child, nextMarks))
  }
  return out
}

function elementToBlock(el: HTMLElement): WysiwygJsonNode | null {
  const tag = el.tagName
  const align = el.style?.textAlign
  const baseAttrs: Record<string, string | number | boolean> = {}
  if (align && align !== 'left') baseAttrs.align = align

  if (/^H[1-6]$/.test(tag)) {
    return {
      type: 'heading',
      attrs: { ...baseAttrs, level: Number(tag.slice(1)) },
      content: collectInline(el, []),
    }
  }
  if (tag === 'P') {
    return {
      type: 'paragraph',
      ...(Object.keys(baseAttrs).length > 0 ? { attrs: baseAttrs } : {}),
      content: collectInline(el, []),
    }
  }
  if (tag === 'HR') return { type: 'horizontalRule' }
  if (tag === 'PRE') {
    const code = el.querySelector('code')
    const lang = el.getAttribute('data-language') || ''
    const text = (code?.textContent || el.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '')
    return {
      type: 'codeBlock',
      ...(lang ? { attrs: { language: lang } } : {}),
      content: text ? [{ type: 'text', text }] : [],
    }
  }
  if (tag === 'BLOCKQUOTE') {
    return { type: 'blockquote', content: childrenToBlocks(el) }
  }
  if (tag === 'DIV' && el.hasAttribute('data-callout')) {
    return {
      type: 'callout',
      attrs: { calloutType: el.getAttribute('data-callout') || 'NOTE' },
      content: childrenToBlocks(el),
    }
  }
  if (tag === 'UL' || tag === 'OL') {
    const isTask = el.getAttribute('data-task-list') === 'true'
    const items = Array.from(el.children)
      .filter((c): c is HTMLElement => c.tagName === 'LI')
      .map((li) => {
        const cb = li.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null
        const checked = cb ? cb.checked : li.getAttribute('data-checked') === 'true'
        return {
          type: isTask ? 'taskItem' : 'listItem',
          ...(isTask ? { attrs: { checked } } : {}),
          content: collectInline(li, []),
        }
      })
    return { type: isTask ? 'taskList' : (tag === 'OL' ? 'orderedList' : 'bulletList'), content: items }
  }
  if (tag === 'TABLE') {
    const rows = Array.from(el.querySelectorAll('tr')).map(tr => ({
      type: 'tableRow',
      content: Array.from(tr.children)
        .filter((c): c is HTMLElement => c.tagName === 'TH' || c.tagName === 'TD')
        .map(cell => ({
          type: cell.tagName === 'TH' ? 'tableHeader' : 'tableCell',
          content: collectInline(cell, []),
        })),
    }))
    return { type: 'table', content: rows }
  }
  if (tag === 'DETAILS') {
    const summaryEl = el.querySelector(':scope > summary')
    const bodyNodes: WysiwygJsonNode[] = []
    for (const child of Array.from(el.childNodes)) {
      if (child === summaryEl) continue
      if (child.nodeType === 1) {
        const b = elementToBlock(child as HTMLElement)
        if (b) bodyNodes.push(b)
      }
    }
    return {
      type: 'details',
      attrs: {
        summary: (summaryEl?.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, ''),
        open: el.hasAttribute('open'),
      },
      content: bodyNodes,
    }
  }
  if (tag === 'FIGURE') {
    const img = el.querySelector('img')
    if (img) {
      const caption = el.querySelector('figcaption')?.textContent || ''
      const width = img.getAttribute('data-width') || img.style.width || ''
      return {
        type: 'image',
        attrs: {
          src: img.getAttribute('src') || '',
          ...(img.getAttribute('alt') ? { alt: img.getAttribute('alt')! } : {}),
          ...(caption ? { caption } : {}),
          ...(width ? { width } : {}),
        },
      }
    }
    const href = el.getAttribute('data-href') || el.querySelector('iframe, video')?.getAttribute('src') || ''
    if (href) {
      return { type: 'embed', attrs: { src: href } }
    }
  }

  const inline = collectInline(el, [])
  if (inline.length === 0) return null
  return { type: 'paragraph', content: inline }
}

function childrenToBlocks(container: HTMLElement): WysiwygJsonNode[] {
  const result: WysiwygJsonNode[] = []
  for (const node of Array.from(container.childNodes)) {
    if (node.nodeType === 3) {
      const text = (node.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim()
      if (text) result.push({ type: 'paragraph', content: [{ type: 'text', text }] })
    }
    else if (node.nodeType === 1) {
      const block = elementToBlock(node as HTMLElement)
      if (block) result.push(block)
    }
  }
  return result
}

/**
 * Convert an HTML string or DOM element into a structured Tiptap-compatible JSON document.
 */
export function htmlToJson(source: string | HTMLElement): WysiwygDocument {
  let root: HTMLElement
  if (typeof source === 'string') {
    root = document.createElement('div')
    root.innerHTML = source
  }
  else {
    root = source
  }
  return { type: 'doc', content: childrenToBlocks(root) }
}

function renderJsonNode(node: WysiwygJsonNode): string {
  switch (node.type) {
    case 'text': {
      let html = escapeHtml(node.text || '')
      for (const mark of node.marks || []) {
        const simpleTag = MARK_TO_TAG[mark.type]
        if (simpleTag) html = `<${simpleTag}>${html}</${simpleTag}>`
        else if (mark.type === 'link' && mark.attrs?.href) {
          const target = mark.attrs.target ? ` target="${escapeHtml(String(mark.attrs.target))}"` : ''
          html = `<a href="${escapeHtml(String(mark.attrs.href))}"${target}>${html}</a>`
        }
        else if (mark.type === 'fontSize' && mark.attrs?.size) {
          const s = Number(mark.attrs.size)
          html = `<span data-font-size="${s}" style="font-size: ${s}px">${html}</span>`
        }
        else if (mark.type === 'fontFamily' && mark.attrs?.family) {
          const f = String(mark.attrs.family).trim().toLowerCase()
          if (/^[a-z0-9-]+$/.test(f)) html = `<span data-font-family="${escapeHtml(f)}">${html}</span>`
        }
        else if (mark.type === 'color' && mark.attrs?.color) {
          const c = escapeHtml(String(mark.attrs.color))
          html = `<span data-color="${c}" style="color: ${c}">${html}</span>`
        }
        else if (mark.type === 'highlight') {
          const c = escapeHtml(String(mark.attrs?.color || '#fef08a'))
          html = `<mark data-highlight="${c}" style="background-color: ${c}">${html}</mark>`
        }
      }
      return html
    }
    case 'hardBreak':
      return '<br>'
    case 'image': {
      const src = escapeHtml(String(node.attrs?.src || ''))
      if (!src) return ''
      const alt = escapeHtml(String(node.attrs?.alt || ''))
      const title = node.attrs?.title ? ` title="${escapeHtml(String(node.attrs.title))}"` : ''
      const width = node.attrs?.width ? ` data-width="${escapeHtml(String(node.attrs.width))}" style="width: ${escapeHtml(String(node.attrs.width))}"` : ''
      const caption = node.attrs?.caption ? `<figcaption>${escapeHtml(String(node.attrs.caption))}</figcaption>` : ''
      return caption ? `<figure class="wysiwyg-image"><img src="${src}" alt="${alt}"${title}${width}>${caption}</figure>` : `<img src="${src}" alt="${alt}"${title}${width}>`
    }
    case 'details': {
      const summary = escapeHtml(String(node.attrs?.summary || 'Toggle'))
      const openAttr = node.attrs?.open ? ' open' : ''
      const body = (node.content || []).map(renderJsonNode).join('') || '<p><br></p>'
      return `<details class="wysiwyg-details"${openAttr}><summary>${summary}</summary>${body}</details>`
    }
    case 'embed': {
      const src = escapeHtml(String(node.attrs?.src || ''))
      return src ? `<figure class="wysiwyg-embed" data-href="${src}"><iframe src="${src}" frameborder="0" allowfullscreen></iframe></figure>` : ''
    }
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level || 2)))
      const align = node.attrs?.align ? ` style="text-align: ${escapeHtml(String(node.attrs.align))}"` : ''
      return `<h${level}${align}>${(node.content || []).map(renderJsonNode).join('')}</h${level}>`
    }
    case 'paragraph': {
      const align = node.attrs?.align ? ` style="text-align: ${escapeHtml(String(node.attrs.align))}"` : ''
      const inner = (node.content || []).map(renderJsonNode).join('')
      return `<p${align}>${inner || '<br>'}</p>`
    }
    case 'horizontalRule':
      return '<hr>'
    case 'codeBlock': {
      const lang = node.attrs?.language ? String(node.attrs.language) : ''
      const attr = lang ? ` data-language="${escapeHtml(lang)}"` : ''
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ''
      const text = (node.content || []).map(n => n.text || '').join('')
      return `<pre${attr}><code${cls}>${escapeHtml(text)}</code></pre>`
    }
    case 'blockquote':
      return `<blockquote>${(node.content || []).map(renderJsonNode).join('')}</blockquote>`
    case 'callout': {
      const ct = escapeHtml(String(node.attrs?.calloutType || 'NOTE'))
      return `<div class="wysiwyg-callout" data-callout="${ct}">${(node.content || []).map(renderJsonNode).join('')}</div>`
    }
    case 'bulletList':
      return `<ul>${(node.content || []).map(renderJsonNode).join('')}</ul>`
    case 'orderedList':
      return `<ol>${(node.content || []).map(renderJsonNode).join('')}</ol>`
    case 'taskList':
      return `<ul data-task-list="true">${(node.content || []).map(renderJsonNode).join('')}</ul>`
    case 'listItem':
      return `<li>${(node.content || []).map(renderJsonNode).join('')}</li>`
    case 'taskItem': {
      const checked = Boolean(node.attrs?.checked)
      return `<li data-checked="${checked}"><input type="checkbox"${checked ? ' checked' : ''}><span>${(node.content || []).map(renderJsonNode).join('')}</span></li>`
    }
    case 'table':
      return `<table><tbody>${(node.content || []).map(renderJsonNode).join('')}</tbody></table>`
    case 'tableRow':
      return `<tr>${(node.content || []).map(renderJsonNode).join('')}</tr>`
    case 'tableHeader':
      return `<th>${(node.content || []).map(renderJsonNode).join('')}</th>`
    case 'tableCell':
      return `<td>${(node.content || []).map(renderJsonNode).join('')}</td>`
    default:
      return (node.content || []).map(renderJsonNode).join('')
  }
}

/**
 * Serialize a `WysiwygDocument` JSON structure back to clean HTML.
 */
export function jsonToHtml(doc: WysiwygDocument): string {
  return (doc.content || []).map(renderJsonNode).join('')
}
