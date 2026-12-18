/**
 * Deterministic W3C Range / DOM Transaction Engine.
 * Zero `document.execCommand()` usage — identical behavior across Chrome,
 * Safari, Firefox, Happy-DOM, and WKWebView.
 */

import type { BlockType, CalloutType, ImageInsertOptions, InlineMark, ListType, SelectionFormatState, TableAction, TextAlign, TocItem } from '../types'
import type { SelectionBookmark } from './history'
import { CLASS_TO_SIZE, DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE, matchCssFontFamily, readFontFamilyFromClassList, SAFE_FONT_ID_RE, ZERO_WIDTH_ANCHOR } from '../../markdown'
import { normalizeUrl } from '../sanitize'

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'LI', 'TD', 'TH', 'SUMMARY'])

const MARK_TAG: Record<InlineMark, string> = {
  bold: 'STRONG',
  italic: 'EM',
  underline: 'U',
  strike: 'S',
  code: 'CODE',
  subscript: 'SUB',
  superscript: 'SUP',
}

export interface TextSlice {
  node: Text
  text: string
}

export function isRangeInSurface(range: Range | null, surface: HTMLElement): range is Range {
  if (!range) return false
  return range.commonAncestorContainer === surface || surface.contains(range.commonAncestorContainer)
}

export function getSelectionRange(surface: HTMLElement): Range | null {
  const win = surface.ownerDocument.defaultView
  const sel = win?.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  return isRangeInSurface(range, surface) ? range : null
}

export function setSelectionRange(surface: HTMLElement, range: Range): void {
  const win = surface.ownerDocument.defaultView
  const sel = win?.getSelection()
  if (!sel) return
  sel.removeAllRanges()
  sel.addRange(range)
}

/** Ensure the surface has at least one block container when empty. */
export function ensureSurfaceBlock(surface: HTMLElement): HTMLElement {
  const doc = surface.ownerDocument
  if (surface.childNodes.length === 0) {
    const p = doc.createElement('p')
    p.appendChild(doc.createElement('br'))
    surface.appendChild(p)
    return p
  }
  const first = surface.firstChild
  if (first && first.nodeType === 1 && BLOCK_TAGS.has((first as HTMLElement).tagName)) {
    return first as HTMLElement
  }
  return surface
}

/**
 * Collect exact selected text slices strictly respecting `startOffset` and
 * `endOffset`. Zero boundary bleed: a range starting at `text.length` yields
 * no slice for that node; a range ending at `0` yields no slice for that node.
 */
export function collectSelectedTextSlices(range: Range): TextSlice[] {
  if (range.collapsed) return []

  if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
    const textNode = range.startContainer as Text
    const slice = textNode.data.slice(range.startOffset, range.endOffset)
    return slice.length > 0 ? [{ node: textNode, text: slice }] : []
  }

  const slices: TextSlice[] = []
  const state = { started: false, ended: false }

  const visit = (node: Node): void => {
    if (state.ended) return
    if (node.nodeType === 3) {
      const textNode = node as Text
      if (textNode === range.startContainer) {
        state.started = true
        const slice = textNode.data.slice(range.startOffset)
        if (slice.length > 0) slices.push({ node: textNode, text: slice })
        return
      }
      if (textNode === range.endContainer) {
        const slice = textNode.data.slice(0, range.endOffset)
        if (slice.length > 0) slices.push({ node: textNode, text: slice })
        state.ended = true
        return
      }
      if (state.started && textNode.data.length > 0) {
        slices.push({ node: textNode, text: textNode.data })
      }
      return
    }

    const children = node.childNodes
    for (let i = 0; i <= children.length; i++) {
      if (node === range.startContainer && i === range.startOffset) state.started = true
      if (node === range.endContainer && i === range.endOffset) {
        state.ended = true
        return
      }
      if (i < children.length) {
        visit(children[i]!)
        if (state.ended) return
      }
    }
  }

  visit(range.commonAncestorContainer)
  return slices
}

function getTopBlocks(surface: HTMLElement): HTMLElement[] {
  return Array.from(surface.children).filter((el): el is HTMLElement => el.nodeType === 1)
}

function textLengthBeforeNode(surface: HTMLElement, target: Node, offset: number): number {
  let total = 0
  let done = false

  const walk = (node: Node): void => {
    if (done) return
    if (node === target) {
      if (node.nodeType === 3) {
        total += Math.min(offset, (node as Text).data.length)
      }
      else {
        const children = node.childNodes
        const limit = Math.min(offset, children.length)
        for (let i = 0; i < limit; i++) {
          total += (children[i]!.textContent || '').length
        }
      }
      done = true
      return
    }
    if (node.nodeType === 3) {
      total += (node as Text).data.length
      return
    }
    for (const child of Array.from(node.childNodes)) {
      walk(child)
      if (done) return
    }
  }

  walk(surface)
  return total
}

export function createBookmark(surface: HTMLElement, range: Range | null): SelectionBookmark | null {
  if (!isRangeInSurface(range, surface)) return null
  const start = textLengthBeforeNode(surface, range.startContainer, range.startOffset)
  const end = range.collapsed ? start : textLengthBeforeNode(surface, range.endContainer, range.endOffset)
  const blocks = getTopBlocks(surface)
  const blockEl = findBlockElement(range.startContainer, surface)
  const blockIndex = blockEl ? Math.max(0, blocks.indexOf(blockEl)) : 0
  return { start, end, blockIndex }
}

function locateCharPosition(surface: HTMLElement, targetOffset: number, preferStart: boolean = false): { node: Node, offset: number } {
  const doc = surface.ownerDocument
  const walker = doc.createTreeWalker(surface, 4) // SHOW_TEXT
  let remaining = Math.max(0, targetOffset)
  let current = walker.nextNode() as Text | null
  let lastText: Text | null = null

  while (current) {
    lastText = current
    const len = current.data.length
    if (preferStart ? remaining < len : remaining <= len) {
      return { node: current, offset: remaining }
    }
    remaining -= len
    current = walker.nextNode() as Text | null
  }

  if (lastText) {
    return { node: lastText, offset: lastText.data.length }
  }

  const block = ensureSurfaceBlock(surface)
  return { node: block, offset: 0 }
}

export function restoreBookmark(surface: HTMLElement, bookmark: SelectionBookmark | null): Range | null {
  if (!bookmark) return null
  const doc = surface.ownerDocument
  const range = doc.createRange()

  const totalText = (surface.textContent || '').length
  if (totalText === 0) {
    const blocks = getTopBlocks(surface)
    const targetBlock = blocks[Math.min(bookmark.blockIndex, Math.max(0, blocks.length - 1))] || ensureSurfaceBlock(surface)
    range.setStart(targetBlock, 0)
    range.collapse(true)
    setSelectionRange(surface, range)
    return range
  }

  const startPos = locateCharPosition(surface, bookmark.start, bookmark.end > bookmark.start)
  const endPos = bookmark.end === bookmark.start ? startPos : locateCharPosition(surface, bookmark.end, false)
  range.setStart(startPos.node, startPos.offset)
  range.setEnd(endPos.node, endPos.offset)
  setSelectionRange(surface, range)
  return range
}

export function matchesMarkElement(el: HTMLElement, mark: InlineMark): boolean {
  const tag = el.tagName
  const style = el.getAttribute('style') || ''
  switch (mark) {
    case 'bold': {
      if (tag === 'STRONG' || tag === 'B') {
        if (/font-weight\s*:\s*(?:normal|lighter|[1-5]\d\d)\b/i.test(style)) return false
        return true
      }
      if (/font-weight\s*:\s*(?:bold|bolder|[6-9]\d\d)\b/i.test(style)) return true
      return false
    }
    case 'italic': {
      if (tag === 'EM' || tag === 'I') {
        if (/font-style\s*:\s*normal\b/i.test(style)) return false
        return true
      }
      if (/font-style\s*:\s*(?:italic|oblique)\b/i.test(style)) return true
      return false
    }
    case 'underline':
      return tag === 'U' || /text-decoration(?:-line)?\s*:[^;]*underline/i.test(style)
    case 'strike':
      return tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || /text-decoration(?:-line)?\s*:[^;]*line-through/i.test(style)
    case 'code':
      return tag === 'CODE' && el.parentElement?.tagName !== 'PRE'
    case 'subscript':
      return tag === 'SUB'
    case 'superscript':
      return tag === 'SUP'
  }
}

export function hasMarkAncestor(node: Node | null, surface: HTMLElement, mark: InlineMark): boolean {
  let cur: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (cur && cur !== surface) {
    if (cur.nodeType === 1 && matchesMarkElement(cur as HTMLElement, mark)) return true
    cur = cur.parentNode
  }
  return false
}

function getCollapsedTarget(range: Range): Node {
  let target: Node = range.startContainer
  if (target.nodeType === 1 && range.startOffset < target.childNodes.length) {
    const child = target.childNodes[range.startOffset]!
    if (child.nodeType === 1 && (child as HTMLElement).tagName !== 'BR') target = child
  }
  return target
}

function getEffectiveSlices(range: Range): TextSlice[] {
  const nonEmpty = collectSelectedTextSlices(range).filter(item => item.text.replaceAll(ZERO_WIDTH_ANCHOR, '').length > 0)
  const meaningful = nonEmpty.filter(item => /\S/.test(item.text.replaceAll(ZERO_WIDTH_ANCHOR, '')))
  return meaningful.length > 0 ? meaningful : nonEmpty
}

export function isMarkActive(surface: HTMLElement, range: Range | null, mark: InlineMark): boolean {
  if (!isRangeInSurface(range, surface)) return false
  if (range.collapsed) return hasMarkAncestor(getCollapsedTarget(range), surface, mark)
  const targets = getEffectiveSlices(range)
  return targets.length > 0 && targets.every(item => hasMarkAncestor(item.node, surface, mark))
}

/**
 * Split any ancestor matching `predicate` around `target` so `target` sits
 * outside the matching ancestor while preserving all other nested inline tags.
 */
export function isolateNodeFromAncestor(
  target: Node,
  surface: HTMLElement,
  predicate: (el: HTMLElement) => boolean,
): void {
  while (target.parentNode && target.parentNode !== surface) {
    let matchEl: HTMLElement | null = null
    let branch: Node = target
    let cursor: Node | null = target.parentNode

    while (cursor && cursor !== surface) {
      if (cursor.nodeType === 1 && predicate(cursor as HTMLElement)) {
        matchEl = cursor as HTMLElement
        break
      }
      branch = cursor
      cursor = cursor.parentNode
    }

    if (!matchEl || !matchEl.parentNode) break

    const splitAround = (parent: HTMLElement, child: Node): void => {
      const before = parent.cloneNode(false) as HTMLElement
      while (parent.firstChild && parent.firstChild !== child) before.appendChild(parent.firstChild)
      if (before.firstChild) parent.before(before)
      const after = parent.cloneNode(false) as HTMLElement
      while (child.nextSibling) after.appendChild(child.nextSibling)
      if (after.firstChild) parent.after(after)
    }

    // Split intermediate inline wrappers between `branch` and `matchEl`
    while (branch.parentNode && branch.parentNode !== matchEl) {
      const parentEl = branch.parentNode as HTMLElement
      splitAround(parentEl, branch)
      branch = parentEl
    }

    splitAround(matchEl, branch)
    matchEl.replaceWith(branch)
  }
}

function sameInlineElement(a: HTMLElement, b: HTMLElement): boolean {
  if (a.tagName !== b.tagName) return false
  if (a.className !== b.className) return false
  if (a.getAttribute('style') !== b.getAttribute('style')) return false
  if (a.getAttribute('href') !== b.getAttribute('href')) return false
  if (a.getAttribute('data-font-size') !== b.getAttribute('data-font-size')) return false
  if (a.getAttribute('data-font-family') !== b.getAttribute('data-font-family')) return false
  if (a.getAttribute('data-color') !== b.getAttribute('data-color')) return false
  if (a.getAttribute('data-highlight') !== b.getAttribute('data-highlight')) return false
  return true
}

const MERGEABLE_INLINE = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'CODE', 'SUB', 'SUP', 'SPAN', 'MARK', 'A'])

export function normalizeInlineElements(surface: HTMLElement): void {
  const walk = (parent: Element): void => {
    let child = parent.firstElementChild
    while (child) {
      walk(child)
      const next = child.nextSibling
      if (
        MERGEABLE_INLINE.has(child.tagName)
        && next
        && next.nodeType === 1
        && sameInlineElement(child as HTMLElement, next as HTMLElement)
      ) {
        const nextEl = next as HTMLElement
        while (nextEl.firstChild) child.appendChild(nextEl.firstChild)
        nextEl.remove()
        continue
      }
      child = child.nextElementSibling
    }
  }
  walk(surface)
  surface.normalize()
}

/**
 * Split partially selected boundary text nodes so every text node inside
 * `range` is 100% selected, returning the exact list of covered Text nodes.
 */
function splitRangeTextBoundaries(range: Range): Text[] {
  if (range.endContainer.nodeType === 3) {
    const endText = range.endContainer as Text
    if (range.endOffset > 0 && range.endOffset < endText.data.length) {
      endText.splitText(range.endOffset)
    }
  }
  if (range.startContainer.nodeType === 3) {
    const startText = range.startContainer as Text
    const sameNode = range.startContainer === range.endContainer
    const prevStart = range.startOffset
    const prevEnd = range.endOffset
    if (prevStart > 0 && prevStart < startText.data.length) {
      const tail = startText.splitText(prevStart)
      range.setStart(tail, 0)
      if (sameNode) range.setEnd(tail, prevEnd - prevStart)
    }
  }
  return collectSelectedTextSlices(range)
    .map(s => s.node)
    .filter(n => n.data.length > 0)
}

function ensureCollapsedAnchor(surface: HTMLElement, range: Range): Text {
  const doc = surface.ownerDocument
  if (range.startContainer.nodeType === 3 && (range.startContainer as Text).data === ZERO_WIDTH_ANCHOR) {
    return range.startContainer as Text
  }
  if (range.startContainer === surface && surface.childNodes.length === 0) {
    const p = ensureSurfaceBlock(surface)
    range.setStart(p, 0)
    range.collapse(true)
  }
  const block = findBlockElement(range.startContainer, surface)
  if (block && block.childNodes.length === 1 && block.firstChild?.nodeName === 'BR') {
    block.firstChild.remove()
    range.setStart(block, 0)
    range.collapse(true)
  }
  const zws = doc.createTextNode(ZERO_WIDTH_ANCHOR)
  if (range.startContainer.nodeType === 3) {
    const txt = range.startContainer as Text
    if (range.startOffset === 0) txt.before(zws)
    else if (range.startOffset >= txt.data.length) txt.after(zws)
    else txt.splitText(range.startOffset).before(zws)
  }
  else {
    range.insertNode(zws)
  }
  return zws
}

function collapseToAnchor(surface: HTMLElement, zws: Text): void {
  const next = surface.ownerDocument.createRange()
  next.setStart(zws, zws.data.length)
  next.collapse(true)
  setSelectionRange(surface, next)
}

/**
 * Toggle an inline mark (`bold`, `italic`, `underline`, `strike`, `code`)
 * cleanly using pure W3C Range / DOM transactions.
 */
export function toggleMark(surface: HTMLElement, range: Range, mark: InlineMark): boolean {
  const doc = surface.ownerDocument
  const tagName = MARK_TAG[mark]

  if (range.collapsed) {
    const active = isMarkActive(surface, range, mark)
    const zws = ensureCollapsedAnchor(surface, range)
    if (active) {
      isolateNodeFromAncestor(zws, surface, el => matchesMarkElement(el, mark))
    }
    else {
      const wrapper = doc.createElement(tagName)
      zws.replaceWith(wrapper)
      wrapper.appendChild(zws)
    }
    collapseToAnchor(surface, zws)
    return false
  }

  // Non-collapsed selection
  const active = isMarkActive(surface, range, mark)
  const textNodes = splitRangeTextBoundaries(range)
  if (textNodes.length === 0) return false

  const bookmark = createBookmark(surface, range)

  for (const textNode of textNodes) {
    if (active) {
      isolateNodeFromAncestor(textNode, surface, el => matchesMarkElement(el, mark))
    }
    else if (!hasMarkAncestor(textNode, surface, mark)) {
      const wrapper = doc.createElement(tagName)
      textNode.replaceWith(wrapper)
      wrapper.appendChild(textNode)
    }
  }

  normalizeInlineElements(surface)
  restoreBookmark(surface, bookmark)
  return true
}

// ---------------------------------------------------------------------------
// Font Size
// ---------------------------------------------------------------------------

export function isSizedSpan(node: Node | null): node is HTMLSpanElement {
  if (!node || node.nodeType !== 1 || (node as HTMLElement).tagName !== 'SPAN') return false
  const el = node as HTMLSpanElement
  if (el.hasAttribute('data-font-size')) return true
  for (const cls of el.classList) {
    if (CLASS_TO_SIZE[cls]) return true
  }
  return Boolean(el.style.fontSize)
}

export function spanFontSize(el: HTMLElement): number | null {
  const data = el.getAttribute('data-font-size')
  if (data) {
    const parsed = Number.parseInt(data, 10)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  for (const cls of el.classList) {
    if (CLASS_TO_SIZE[cls]) return CLASS_TO_SIZE[cls]!
  }
  const styleSize = el.style?.fontSize
  if (styleSize) {
    const m = /^(\d+(?:\.\d+)?)px$/i.exec(styleSize.trim())
    if (m) return Math.round(Number.parseFloat(m[1]!))
  }
  return null
}

export function blockDefaultFontSize(node: Node | null, surface: HTMLElement, defaultSize: number = DEFAULT_FONT_SIZE): number {
  let cur: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (cur && cur !== surface) {
    if (cur.nodeType === 1) {
      const tag = (cur as HTMLElement).tagName
      if (tag === 'H1') return 30
      if (tag === 'H2') return 24
      if (tag === 'H3') return 20
      if (tag === 'H4') return 18
    }
    cur = cur.parentNode
  }
  return defaultSize
}

export function resolveNodeFontSize(node: Node | null, surface: HTMLElement, defaultSize: number = DEFAULT_FONT_SIZE): number {
  let cur: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (cur && cur !== surface) {
    if (cur.nodeType === 1) {
      const explicit = spanFontSize(cur as HTMLElement)
      if (explicit) return explicit
    }
    cur = cur.parentNode
  }
  return blockDefaultFontSize(node, surface, defaultSize)
}

export function readFontSizeState(
  surface: HTMLElement,
  range: Range | null,
  defaultSize: number = DEFAULT_FONT_SIZE,
): { fontSize: number | null, stepBase: number } {
  if (!isRangeInSurface(range, surface)) {
    return { fontSize: defaultSize, stepBase: defaultSize }
  }
  if (range.collapsed) {
    const size = resolveNodeFontSize(getCollapsedTarget(range), surface, defaultSize)
    return { fontSize: size, stepBase: size }
  }

  const targets = getEffectiveSlices(range)
  if (targets.length === 0) {
    const size = resolveNodeFontSize(range.startContainer, surface, defaultSize)
    return { fontSize: size, stepBase: size }
  }

  const firstSize = resolveNodeFontSize(targets[0]!.node, surface, defaultSize)
  const uniform = targets.every(item => resolveNodeFontSize(item.node, surface, defaultSize) === firstSize)
  return { fontSize: uniform ? firstSize : null, stepBase: firstSize }
}

function createSizedSpan(doc: Document, size: number, inlineStyles: boolean = true): HTMLSpanElement {
  const span = doc.createElement('span')
  span.setAttribute('data-font-size', String(size))
  if (inlineStyles) span.style.fontSize = `${size}px`
  return span
}

export function applyFontSize(
  surface: HTMLElement,
  range: Range,
  targetSize: number,
  defaultSize: number = DEFAULT_FONT_SIZE,
  inlineStyles: boolean = true,
): boolean {
  const doc = surface.ownerDocument

  if (range.collapsed) {
    const baseSize = blockDefaultFontSize(range.startContainer, surface, defaultSize)
    const zws = ensureCollapsedAnchor(surface, range)
    isolateNodeFromAncestor(zws, surface, el => isSizedSpan(el))
    if (targetSize !== baseSize) {
      const wrapper = createSizedSpan(doc, targetSize, inlineStyles)
      zws.replaceWith(wrapper)
      wrapper.appendChild(zws)
    }
    collapseToAnchor(surface, zws)
    return false
  }

  const textNodes = splitRangeTextBoundaries(range)
  if (textNodes.length === 0) return false
  const bookmark = createBookmark(surface, range)

  for (const textNode of textNodes) {
    isolateNodeFromAncestor(textNode, surface, el => isSizedSpan(el))
    const baseSize = blockDefaultFontSize(textNode, surface, defaultSize)
    if (targetSize !== baseSize) {
      const wrapper = createSizedSpan(doc, targetSize, inlineStyles)
      textNode.replaceWith(wrapper)
      wrapper.appendChild(textNode)
    }
  }

  normalizeInlineElements(surface)
  restoreBookmark(surface, bookmark)
  return true
}

// ---------------------------------------------------------------------------
// Font Family
// ---------------------------------------------------------------------------

function isFontFamilySpan(node: Node | null): node is HTMLSpanElement {
  if (!node || node.nodeType !== 1 || (node as HTMLElement).tagName !== 'SPAN') return false
  const el = node as HTMLSpanElement
  return el.hasAttribute('data-font-family') || Boolean(readFontFamilyFromClassList(el.classList)) || Boolean(el.style.fontFamily)
}

function spanFontFamily(el: HTMLElement): string | null {
  const data = (el.getAttribute('data-font-family') || '').trim().toLowerCase()
  if (data && SAFE_FONT_ID_RE.test(data)) return data
  return readFontFamilyFromClassList(el.classList) || (el.style?.fontFamily ? matchCssFontFamily(el.style.fontFamily) : null)
}

function resolveNodeFontFamily(
  node: Node | null,
  surface: HTMLElement,
  defaultFamily: string = DEFAULT_FONT_FAMILY,
): string {
  let cur: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (cur && cur !== surface) {
    if (cur.nodeType === 1) {
      const explicit = spanFontFamily(cur as HTMLElement)
      if (explicit) return explicit
    }
    cur = cur.parentNode
  }
  return defaultFamily
}

function readFontFamilyState(
  surface: HTMLElement,
  range: Range | null,
  defaultFamily: string = DEFAULT_FONT_FAMILY,
): string | null {
  if (!isRangeInSurface(range, surface)) return defaultFamily
  if (range.collapsed) {
    return resolveNodeFontFamily(getCollapsedTarget(range), surface, defaultFamily)
  }

  const targets = getEffectiveSlices(range)
  if (targets.length === 0) {
    return resolveNodeFontFamily(range.startContainer, surface, defaultFamily)
  }

  const firstFamily = resolveNodeFontFamily(targets[0]!.node, surface, defaultFamily)
  const uniform = targets.every(item => resolveNodeFontFamily(item.node, surface, defaultFamily) === firstFamily)
  return uniform ? firstFamily : null
}

function createFontFamilySpan(
  doc: Document,
  family: string,
  stack: string | undefined,
  inlineStyles: boolean = true,
): HTMLSpanElement {
  const span = doc.createElement('span')
  span.setAttribute('data-font-family', family)
  if (inlineStyles && stack) span.style.fontFamily = stack
  return span
}

export function applyFontFamily(
  surface: HTMLElement,
  range: Range,
  targetFamily: string,
  defaultFamily: string = DEFAULT_FONT_FAMILY,
  stack?: string,
  inlineStyles: boolean = true,
): boolean {
  const cleanTarget = targetFamily.trim().toLowerCase()
  if (!SAFE_FONT_ID_RE.test(cleanTarget)) return false
  return applyInlineWrapper(
    surface,
    range,
    isFontFamilySpan,
    cleanTarget === defaultFamily ? null : doc => createFontFamilySpan(doc, cleanTarget, stack, inlineStyles),
  )
}

// ---------------------------------------------------------------------------
// Text Color & Highlight
// ---------------------------------------------------------------------------

function applyInlineWrapper(
  surface: HTMLElement,
  range: Range,
  predicate: (el: HTMLElement) => boolean,
  createWrapper: ((doc: Document) => HTMLElement) | null,
): boolean {
  const doc = surface.ownerDocument

  if (range.collapsed) {
    const zws = ensureCollapsedAnchor(surface, range)
    isolateNodeFromAncestor(zws, surface, predicate)
    if (createWrapper) {
      const wrap = createWrapper(doc)
      zws.replaceWith(wrap)
      wrap.appendChild(zws)
    }
    collapseToAnchor(surface, zws)
    return false
  }

  const textNodes = splitRangeTextBoundaries(range)
  if (textNodes.length === 0) return false
  const bookmark = createBookmark(surface, range)

  for (const textNode of textNodes) {
    isolateNodeFromAncestor(textNode, surface, predicate)
    if (createWrapper) {
      const wrap = createWrapper(doc)
      textNode.replaceWith(wrap)
      wrap.appendChild(textNode)
    }
  }

  normalizeInlineElements(surface)
  restoreBookmark(surface, bookmark)
  return true
}

export function applyColor(surface: HTMLElement, range: Range, color: string | null): boolean {
  return applyInlineWrapper(
    surface,
    range,
    el => el.tagName === 'SPAN' && (el.hasAttribute('data-color') || Boolean(el.style.color)),
    color
      ? (doc) => {
          const span = doc.createElement('span')
          span.setAttribute('data-color', color)
          span.style.color = color
          return span
        }
      : null,
  )
}

export function applyHighlight(surface: HTMLElement, range: Range, color: string | null): boolean {
  return applyInlineWrapper(
    surface,
    range,
    el => el.tagName === 'MARK',
    color
      ? (doc) => {
          const mark = doc.createElement('mark')
          mark.setAttribute('data-highlight', color)
          mark.style.backgroundColor = color
          return mark
        }
      : null,
  )
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export function findAncestorTag(node: Node | null, surface: HTMLElement, tagName: string): HTMLElement | null {
  const target = tagName.toUpperCase()
  let cur: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (cur && cur !== surface) {
    if (cur.nodeType === 1 && (cur as HTMLElement).tagName === target) return cur as HTMLElement
    cur = cur.parentNode
  }
  return null
}

export function applyLink(surface: HTMLElement, range: Range, href: string, targetBlank: boolean = false): boolean {
  const doc = surface.ownerDocument
  const existing = findAncestorTag(range.commonAncestorContainer, surface, 'A')

  if (range.collapsed) {
    if (existing) {
      existing.setAttribute('href', href)
      if (targetBlank) {
        existing.setAttribute('target', '_blank')
        existing.setAttribute('rel', 'noopener noreferrer')
      }
      return true
    }
    const a = doc.createElement('a')
    a.setAttribute('href', href)
    if (targetBlank) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    }
    a.textContent = href
    const block = findBlockElement(range.startContainer, surface)
    if (block && block.childNodes.length === 1 && block.firstChild?.nodeName === 'BR') {
      block.firstChild.remove()
      block.appendChild(a)
    }
    else {
      range.insertNode(a)
    }
    const next = doc.createRange()
    next.setStartAfter(a)
    next.collapse(true)
    setSelectionRange(surface, next)
    return true
  }

  const textNodes = splitRangeTextBoundaries(range)
  if (textNodes.length === 0) return false
  const bookmark = createBookmark(surface, range)

  for (const textNode of textNodes) {
    isolateNodeFromAncestor(textNode, surface, el => el.tagName === 'A')
    const a = doc.createElement('a')
    a.setAttribute('href', href)
    if (targetBlank) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    }
    textNode.replaceWith(a)
    a.appendChild(textNode)
  }

  normalizeInlineElements(surface)
  restoreBookmark(surface, bookmark)
  return true
}

export function removeLink(surface: HTMLElement, range: Range): boolean {
  const bookmark = createBookmark(surface, range)
  if (range.collapsed) {
    const a = findAncestorTag(range.startContainer, surface, 'A')
    if (!a) return false
    a.replaceWith(...Array.from(a.childNodes))
    restoreBookmark(surface, bookmark)
    return true
  }

  const textNodes = splitRangeTextBoundaries(range)
  let changed = false
  for (const textNode of textNodes) {
    if (findAncestorTag(textNode, surface, 'A')) {
      isolateNodeFromAncestor(textNode, surface, el => el.tagName === 'A')
      changed = true
    }
  }
  if (changed) {
    normalizeInlineElements(surface)
    restoreBookmark(surface, bookmark)
  }
  return changed
}

// ---------------------------------------------------------------------------
// Blocks, Lists, Callouts, Alignment, Code Block, HR, Tables, Clear Format
// ---------------------------------------------------------------------------

export function findBlockElement(node: Node | null, surface: HTMLElement): HTMLElement | null {
  let cur: Node | null = node?.nodeType === 3 ? node.parentNode : node
  while (cur && cur !== surface) {
    if (cur.nodeType === 1 && BLOCK_TAGS.has((cur as HTMLElement).tagName)) {
      return cur as HTMLElement
    }
    cur = cur.parentNode
  }
  return null
}

function findTopLevelChild(node: Node | null, surface: HTMLElement): HTMLElement | null {
  let cur: Node | null = node
  while (cur && cur.parentNode !== surface) {
    cur = cur.parentNode
  }
  return cur && cur.nodeType === 1 ? (cur as HTMLElement) : null
}

function getSelectedBlocks(surface: HTMLElement, range: Range): HTMLElement[] {
  const startTop = findTopLevelChild(range.startContainer, surface)
  const endTop = findTopLevelChild(range.endContainer, surface)
  if (!startTop) return [ensureSurfaceBlock(surface)]
  if (!endTop || startTop === endTop) return [startTop]

  const result: HTMLElement[] = []
  let cur: Node | null = startTop
  while (cur) {
    if (cur.nodeType === 1) result.push(cur as HTMLElement)
    if (cur === endTop) break
    cur = cur.nextSibling
  }
  return result.length > 0 ? result : [startTop]
}

export function setBlockType(surface: HTMLElement, range: Range, blockType: BlockType, calloutType: CalloutType = 'NOTE'): boolean {
  const doc = surface.ownerDocument
  const bookmark = createBookmark(surface, range)
  const blocks = getSelectedBlocks(surface, range)

  const allAlreadyTarget = blocks.every((el) => {
    if (blockType === 'callout') {
      return el.tagName === 'DIV' && el.getAttribute('data-callout') === calloutType
    }
    return el.tagName === blockType.toUpperCase()
  })

  const effectiveType: BlockType = allAlreadyTarget && blockType !== 'p' ? 'p' : blockType

  for (const el of blocks) {
    // Unwrap callout or blockquote back to inner paragraph if converting to something else
    if (effectiveType === 'callout') {
      const wrapper = doc.createElement('div')
      wrapper.className = 'wysiwyg-callout'
      wrapper.setAttribute('data-callout', calloutType)
      if (el.tagName === 'DIV' && el.hasAttribute('data-callout')) {
        while (el.firstChild) wrapper.appendChild(el.firstChild)
      }
      else {
        const p = doc.createElement('p')
        while (el.firstChild) p.appendChild(el.firstChild)
        if (!p.firstChild) p.appendChild(doc.createElement('br'))
        wrapper.appendChild(p)
      }
      el.replaceWith(wrapper)
      continue
    }

    if (effectiveType === 'blockquote') {
      const bq = doc.createElement('blockquote')
      const p = doc.createElement('p')
      while (el.firstChild) p.appendChild(el.firstChild)
      if (!p.firstChild) p.appendChild(doc.createElement('br'))
      bq.appendChild(p)
      el.replaceWith(bq)
      continue
    }

    if (effectiveType === 'pre') {
      const pre = doc.createElement('pre')
      const code = doc.createElement('code')
      code.textContent = (el.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '') || ''
      pre.appendChild(code)
      el.replaceWith(pre)
      continue
    }

    const replacement = doc.createElement(effectiveType)
    if (el.style.textAlign) replacement.style.textAlign = el.style.textAlign
    if (el.tagName === 'BLOCKQUOTE' || (el.tagName === 'DIV' && el.hasAttribute('data-callout'))) {
      const innerP = el.querySelector('p')
      if (innerP) {
        while (innerP.firstChild) replacement.appendChild(innerP.firstChild)
      }
      else {
        while (el.firstChild) replacement.appendChild(el.firstChild)
      }
    }
    else if (el.tagName === 'PRE') {
      replacement.textContent = el.textContent || ''
    }
    else if (el.tagName === 'UL' || el.tagName === 'OL') {
      const firstLi = el.querySelector('li')
      if (firstLi) {
        firstLi.querySelector('input[type="checkbox"]')?.remove()
        while (firstLi.firstChild) replacement.appendChild(firstLi.firstChild)
      }
    }
    else {
      while (el.firstChild) replacement.appendChild(el.firstChild)
    }
    if (!replacement.firstChild) replacement.appendChild(doc.createElement('br'))
    el.replaceWith(replacement)
  }

  restoreBookmark(surface, bookmark)
  return true
}

export function toggleList(surface: HTMLElement, range: Range, listType: ListType): boolean {
  const doc = surface.ownerDocument
  const bookmark = createBookmark(surface, range)
  const existingList = findAncestorTag(range.startContainer, surface, 'UL') || findAncestorTag(range.startContainer, surface, 'OL')

  const existingType: ListType | null = existingList
    ? (existingList.getAttribute('data-task-list') === 'true' ? 'task' : (existingList.tagName === 'OL' ? 'ol' : 'ul'))
    : null

  if (existingList && existingType === listType) {
    // Unwrap list items into paragraphs
    const frag = doc.createDocumentFragment()
    for (const li of Array.from(existingList.children)) {
      const p = doc.createElement('p')
      const span = li.querySelector(':scope > span')
      if (listType === 'task' && span) {
        while (span.firstChild) p.appendChild(span.firstChild)
      }
      else {
        li.querySelector(':scope > input[type="checkbox"]')?.remove()
        while (li.firstChild) p.appendChild(li.firstChild)
      }
      if (!p.firstChild) p.appendChild(doc.createElement('br'))
      frag.appendChild(p)
    }
    existingList.replaceWith(frag)
    restoreBookmark(surface, bookmark)
    return true
  }

  if (existingList && existingType !== listType) {
    const nextList = doc.createElement(listType === 'ol' ? 'ol' : 'ul')
    if (listType === 'task') nextList.setAttribute('data-task-list', 'true')
    for (const li of Array.from(existingList.children)) {
      const nextLi = doc.createElement('li')
      const oldCheckbox = li.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null
      const oldSpan = li.querySelector(':scope > span')
      if (listType === 'task') {
        const checked = oldCheckbox?.checked ?? false
        nextLi.setAttribute('data-checked', String(checked))
        const cb = doc.createElement('input')
        cb.type = 'checkbox'
        cb.checked = checked
        const span = doc.createElement('span')
        if (oldSpan) {
          while (oldSpan.firstChild) span.appendChild(oldSpan.firstChild)
        }
        else {
          oldCheckbox?.remove()
          while (li.firstChild) span.appendChild(li.firstChild)
        }
        nextLi.append(cb, span)
      }
      else {
        if (oldSpan) {
          while (oldSpan.firstChild) nextLi.appendChild(oldSpan.firstChild)
        }
        else {
          oldCheckbox?.remove()
          while (li.firstChild) nextLi.appendChild(li.firstChild)
        }
      }
      nextList.appendChild(nextLi)
    }
    existingList.replaceWith(nextList)
    restoreBookmark(surface, bookmark)
    return true
  }

  // Convert selected blocks into a list
  const blocks = getSelectedBlocks(surface, range)
  const list = doc.createElement(listType === 'ol' ? 'ol' : 'ul')
  if (listType === 'task') list.setAttribute('data-task-list', 'true')

  for (const block of blocks) {
    const li = doc.createElement('li')
    if (listType === 'task') {
      li.setAttribute('data-checked', 'false')
      const cb = doc.createElement('input')
      cb.type = 'checkbox'
      const span = doc.createElement('span')
      while (block.firstChild) span.appendChild(block.firstChild)
      if (!span.firstChild) span.appendChild(doc.createElement('br'))
      li.append(cb, span)
    }
    else {
      while (block.firstChild) li.appendChild(block.firstChild)
      if (!li.firstChild) li.appendChild(doc.createElement('br'))
    }
    list.appendChild(li)
  }

  blocks[0]!.replaceWith(list)
  for (let i = 1; i < blocks.length; i++) blocks[i]!.remove()
  restoreBookmark(surface, bookmark)
  return true
}

export function setAlignment(surface: HTMLElement, range: Range, align: TextAlign): boolean {
  const bookmark = createBookmark(surface, range)
  const blocks = getSelectedBlocks(surface, range)
  for (const block of blocks) {
    if (align === 'left') block.style.removeProperty('text-align')
    else block.style.textAlign = align
  }
  restoreBookmark(surface, bookmark)
  return true
}

export function insertHorizontalRule(surface: HTMLElement, range: Range): boolean {
  insertBlockWithTrailingP(surface, range, surface.ownerDocument.createElement('hr'))
  return true
}

export function insertTable(surface: HTMLElement, range: Range, rows: number = 3, cols: number = 3): boolean {
  const doc = surface.ownerDocument
  const table = doc.createElement('table')
  const thead = doc.createElement('thead')
  const headRow = doc.createElement('tr')
  for (let c = 0; c < cols; c++) {
    const th = doc.createElement('th')
    th.textContent = `Header ${c + 1}`
    headRow.appendChild(th)
  }
  thead.appendChild(headRow)
  table.appendChild(thead)

  const tbody = doc.createElement('tbody')
  for (let r = 1; r < rows; r++) {
    const tr = doc.createElement('tr')
    for (let c = 0; c < cols; c++) {
      const td = doc.createElement('td')
      td.appendChild(doc.createElement('br'))
      tr.appendChild(td)
    }
    tbody.appendChild(tr)
  }
  table.appendChild(tbody)

  const afterP = doc.createElement('p')
  afterP.appendChild(doc.createElement('br'))

  const top = findTopLevelChild(range.startContainer, surface)
  if (top && (top.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim() === '') {
    top.replaceWith(table, afterP)
  }
  else if (top) {
    top.after(table, afterP)
  }
  else {
    surface.append(table, afterP)
  }

  const firstCell = table.querySelector('th, td')
  if (firstCell) {
    const next = doc.createRange()
    next.selectNodeContents(firstCell)
    setSelectionRange(surface, next)
  }
  return true
}

export function performTableAction(surface: HTMLElement, range: Range, action: TableAction): boolean {
  const doc = surface.ownerDocument
  const cell = findAncestorTag(range.startContainer, surface, 'TD') || findAncestorTag(range.startContainer, surface, 'TH')
  const row = cell?.parentElement as HTMLTableRowElement | null
  const table = findAncestorTag(range.startContainer, surface, 'TABLE') as HTMLTableElement | null
  if (!table) return false

  const focusStart = (target: Element | undefined): void => {
    if (!target) return
    const next = doc.createRange()
    next.setStart(target, 0)
    next.collapse(true)
    setSelectionRange(surface, next)
  }

  if (action === 'deleteTable') {
    const p = doc.createElement('p')
    p.appendChild(doc.createElement('br'))
    table.replaceWith(p)
    focusStart(p)
    return true
  }

  if (!cell || !row) return false
  const colIndex = Array.from(row.children).indexOf(cell)
  const colCount = row.children.length

  if (action === 'addRowAfter' || action === 'addRowBefore') {
    const newRow = doc.createElement('tr')
    for (let c = 0; c < colCount; c++) {
      const td = doc.createElement('td')
      td.appendChild(doc.createElement('br'))
      newRow.appendChild(td)
    }
    if (action === 'addRowBefore') row.before(newRow)
    else if (row.parentElement?.tagName === 'THEAD') {
      let tbody = table.querySelector('tbody')
      if (!tbody) {
        tbody = doc.createElement('tbody')
        table.appendChild(tbody)
      }
      tbody.prepend(newRow)
    }
    else row.after(newRow)
    focusStart(newRow.children[Math.min(colIndex, newRow.children.length - 1)])
    return true
  }

  if (action === 'deleteRow') {
    const allRows = Array.from(table.querySelectorAll('tr'))
    if (allRows.length <= 1) return performTableAction(surface, range, 'deleteTable')
    const rowIdx = allRows.indexOf(row)
    const fallbackRow = allRows[rowIdx + 1] || allRows[rowIdx - 1]
    row.remove()
    focusStart(fallbackRow?.children[Math.min(colIndex, fallbackRow.children.length - 1)])
    return true
  }

  if (action === 'addColAfter' || action === 'addColBefore') {
    for (const tr of Array.from(table.querySelectorAll('tr'))) {
      const newCell = doc.createElement(tr.parentElement?.tagName === 'THEAD' ? 'th' : 'td')
      newCell.appendChild(doc.createElement('br'))
      const ref = tr.children[colIndex]
      if (ref) action === 'addColBefore' ? ref.before(newCell) : ref.after(newCell)
      else tr.appendChild(newCell)
    }
    return true
  }

  if (action === 'deleteCol') {
    if (colCount <= 1) return performTableAction(surface, range, 'deleteTable')
    for (const tr of Array.from(table.querySelectorAll('tr'))) tr.children[colIndex]?.remove()
    focusStart(row.children[Math.min(colIndex, row.children.length - 1)])
    return true
  }

  return false
}

export function clearFormatting(surface: HTMLElement, range: Range): boolean {
  const bookmark = createBookmark(surface, range)
  const isFormattingWrapper = (el: HTMLElement): boolean =>
    ['STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'STRIKE', 'CODE', 'SUB', 'SUP', 'MARK', 'SPAN', 'A'].includes(el.tagName)
    && el.parentElement?.tagName !== 'PRE'

  if (!range.collapsed) {
    const textNodes = splitRangeTextBoundaries(range)
    for (const textNode of textNodes) {
      isolateNodeFromAncestor(textNode, surface, isFormattingWrapper)
    }
  }
  else {
    setBlockType(surface, range, 'p')
    const blocks = getSelectedBlocks(surface, range)
    for (const block of blocks) {
      block.removeAttribute('style')
    }
  }

  normalizeInlineElements(surface)
  restoreBookmark(surface, bookmark)
  return true
}

/** Remove empty inline anchor wrappers left over from collapsed-caret toggles. */
export function stripEmptyAnchors(html: string): string {
  let cleaned = html.replaceAll(ZERO_WIDTH_ANCHOR, '')
  let prev = ''
  while (cleaned !== prev) {
    prev = cleaned
    cleaned = cleaned.replace(/<(strong|b|em|i|u|s|del|code|sub|sup|mark|span)\b[^>]*><\/\1>/gi, '')
  }
  return cleaned
}

/** Indent the current `<li>` into a nested list inside its previous sibling `<li>`. */
export function indentListItem(surface: HTMLElement, range: Range): boolean {
  const li = findAncestorTag(range.startContainer, surface, 'LI')
  const list = li?.parentElement
  if (!li || !list || (list.tagName !== 'UL' && list.tagName !== 'OL')) return false
  const prevLi = li.previousElementSibling
  if (!prevLi || prevLi.tagName !== 'LI') return false

  const doc = surface.ownerDocument
  const bookmark = createBookmark(surface, range)
  let subList = Array.from(prevLi.children).find(el => el.tagName === list.tagName) as HTMLElement | undefined
  if (!subList) {
    subList = doc.createElement(list.tagName.toLowerCase())
    if (list.getAttribute('data-task-list') === 'true') subList.setAttribute('data-task-list', 'true')
    prevLi.appendChild(subList)
  }
  subList.appendChild(li)
  restoreBookmark(surface, bookmark)
  return true
}

/** Outdent the current `<li>` one level up (or convert a top-level `<li>` into a `<p>`). */
export function outdentListItem(surface: HTMLElement, range: Range): boolean {
  const li = findAncestorTag(range.startContainer, surface, 'LI')
  const list = li?.parentElement
  if (!li || !list || (list.tagName !== 'UL' && list.tagName !== 'OL')) return false

  const doc = surface.ownerDocument
  const bookmark = createBookmark(surface, range)
  const parentLi = list.parentElement
  if (parentLi && parentLi.tagName === 'LI' && parentLi.parentElement) {
    // Move any trailing siblings of `li` into a nested sub-list inside `li`
    const trailing: Element[] = []
    let next = li.nextElementSibling
    while (next) {
      trailing.push(next)
      next = next.nextElementSibling
    }
    if (trailing.length > 0) {
      const sub = doc.createElement(list.tagName.toLowerCase())
      if (list.getAttribute('data-task-list') === 'true') sub.setAttribute('data-task-list', 'true')
      for (const t of trailing) sub.appendChild(t)
      li.appendChild(sub)
    }
    parentLi.after(li)
    if (list.children.length === 0) list.remove()
    restoreBookmark(surface, bookmark)
    return true
  }

  // Top-level list item -> unwrap into `<p>`
  const p = doc.createElement('p')
  const span = li.querySelector(':scope > span')
  if (li.hasAttribute('data-checked') && span) {
    while (span.firstChild) p.appendChild(span.firstChild)
  }
  else {
    for (const child of Array.from(li.childNodes)) {
      if (child.nodeType === 1 && (child as HTMLElement).tagName === 'INPUT') continue
      p.appendChild(child)
    }
  }
  if (!p.firstChild) p.appendChild(doc.createElement('br'))
  if (list.children.length === 1) list.replaceWith(p)
  else {
    li.remove()
    list.after(p)
  }
  restoreBookmark(surface, bookmark)
  return true
}

/** Convert block to `<p>` when Backspace is pressed at offset 0 of a heading, blockquote, callout, empty pre, or list item. */
export function unwrapBlockOnBackspace(surface: HTMLElement, range: Range): boolean {
  if (!range.collapsed) return false
  const block = findBlockElement(range.startContainer, surface)
  if (!block || block === surface) return false

  // Verify caret is strictly at start offset 0 of the block
  const probe = surface.ownerDocument.createRange()
  probe.setStart(block, 0)
  probe.setEnd(range.startContainer, range.startOffset)
  if (probe.toString().replaceAll(ZERO_WIDTH_ANCHOR, '').length > 0) return false

  const li = block.tagName === 'LI' ? block : findAncestorTag(block, surface, 'LI')
  if (li) {
    return outdentListItem(surface, range)
  }

  if (/^H[1-6]$/.test(block.tagName)) {
    return setBlockType(surface, range, 'p')
  }

  if (block.tagName === 'PRE') {
    if ((block.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim() !== '') return false
    return setBlockType(surface, range, 'p')
  }

  const bq = findAncestorTag(block, surface, 'BLOCKQUOTE')
  const callout = block.closest('[data-callout]') as HTMLElement | null
  const container = bq || (callout && surface.contains(callout) ? callout : null)
  if (container && container.firstElementChild === block) {
    const doc = surface.ownerDocument
    const p = doc.createElement('p')
    while (block.firstChild) p.appendChild(block.firstChild)
    if (!p.firstChild) p.appendChild(doc.createElement('br'))
    if (container.children.length <= 1) container.replaceWith(p)
    else {
      block.remove()
      container.before(p)
    }
    const next = doc.createRange()
    next.setStart(p, 0)
    next.collapse(true)
    setSelectionRange(surface, next)
    return true
  }

  return false
}

function insertBlockWithTrailingP(surface: HTMLElement, range: Range, el: HTMLElement, focusTarget?: HTMLElement): void {
  const doc = surface.ownerDocument
  const p = doc.createElement('p')
  p.appendChild(doc.createElement('br'))
  const block = findBlockElement(range.startContainer, surface)
  if (block && block !== surface) {
    if ((block.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim() === '') block.replaceWith(el)
    else block.after(el)
  }
  else {
    surface.appendChild(el)
  }
  el.after(p)
  const next = doc.createRange()
  next.setStart(focusTarget || p, 0)
  next.collapse(true)
  setSelectionRange(surface, next)
}

/** Insert a semantic `<figure class="wysiwyg-image">` block with optional alt, caption, and width. */
export function insertImageNode(surface: HTMLElement, range: Range, options: ImageInsertOptions): boolean {
  const src = options.src.trim()
  if (!src) return false
  const safeSrc = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(src) ? src : normalizeUrl(src)
  if (!safeSrc) return false

  const doc = surface.ownerDocument
  const fig = doc.createElement('figure')
  fig.className = 'wysiwyg-image'
  const img = doc.createElement('img')
  img.src = safeSrc
  if (options.alt) img.alt = options.alt
  if (options.width && /^\d+(?:%|px)$/.test(options.width)) {
    img.setAttribute('data-width', options.width)
    img.style.width = options.width
  }
  fig.appendChild(img)
  if (options.caption) {
    const cap = doc.createElement('figcaption')
    cap.textContent = options.caption
    fig.appendChild(cap)
  }
  insertBlockWithTrailingP(surface, range, fig)
  return true
}

/** Parse a YouTube, Vimeo, Loom, or direct video URL into an embeddable descriptor. */
export function parseEmbedUrl(raw: string): { kind: 'iframe' | 'video', embedSrc: string, href: string } | null {
  const href = normalizeUrl(raw)
  if (!href) return null
  const yt = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/i.exec(href)
  if (yt) return { kind: 'iframe', embedSrc: `https://www.youtube-nocookie.com/embed/${yt[1]}`, href }
  const vimeo = /vimeo\.com\/(?:video\/)?(\d+)/i.exec(href)
  if (vimeo) return { kind: 'iframe', embedSrc: `https://player.vimeo.com/video/${vimeo[1]}`, href }
  const loom = /loom\.com\/(?:share|embed)\/([a-f0-9]+)/i.exec(href)
  if (loom) return { kind: 'iframe', embedSrc: `https://www.loom.com/embed/${loom[1]}`, href }
  if (/\.(?:mp4|webm|ogg)(?:$|[?#])/i.test(href)) return { kind: 'video', embedSrc: href, href }
  return null
}

/** Insert a responsive YouTube, Vimeo, Loom, or HTML5 video embed block. */
export function insertEmbedNode(surface: HTMLElement, range: Range, url: string): boolean {
  const parsed = parseEmbedUrl(url)
  if (!parsed) return false

  const doc = surface.ownerDocument
  const fig = doc.createElement('figure')
  fig.className = 'wysiwyg-embed'
  fig.setAttribute('data-href', parsed.href)
  const media = doc.createElement(parsed.kind)
  media.src = parsed.embedSrc
  if (parsed.kind === 'video') {
    const videoEl = media as HTMLVideoElement
    videoEl.controls = true
  }
  else {
    media.setAttribute('allowfullscreen', '')
    media.setAttribute('loading', 'lazy')
  }
  fig.appendChild(media)
  insertBlockWithTrailingP(surface, range, fig)
  return true
}

/** Insert a collapsible Notion/Tiptap-style `<details><summary>` toggle block. */
export function insertDetailsBlock(surface: HTMLElement, range: Range, summaryText: string = 'Toggle heading'): boolean {
  const doc = surface.ownerDocument
  const details = doc.createElement('details')
  details.className = 'wysiwyg-details'
  details.setAttribute('open', '')
  const summary = doc.createElement('summary')
  summary.textContent = summaryText
  const body = doc.createElement('p')
  body.appendChild(doc.createElement('br'))
  details.append(summary, body)
  insertBlockWithTrailingP(surface, range, details, body)
  return true
}

/** Extract a live Table of Contents from all `h1`–`h6` headings, assigning unique slug IDs. */
export function extractToc(surface: HTMLElement): TocItem[] {
  const used = new Map<string, number>()
  const items: TocItem[] = []
  const headings = surface.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')
  for (const el of Array.from(headings)) {
    const text = (el.textContent || '').replaceAll(ZERO_WIDTH_ANCHOR, '').trim()
    if (!text) continue
    const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section'
    const count = (used.get(base) ?? 0) + 1
    used.set(base, count)
    const id = count === 1 ? base : `${base}-${count}`
    if (el.id !== id) el.id = id
    items.push({
      id,
      level: Number(el.tagName[1]) as TocItem['level'],
      text,
      element: el,
    })
  }
  return items
}

/** Read complete Google-Docs-compliant format state for the active selection. */
export function readSelectionFormatState(
  surface: HTMLElement,
  range: Range | null,
  options: { defaultFontSize: number, defaultFontFamily?: string, canUndo: boolean, canRedo: boolean, fullscreen?: boolean, sourceView?: boolean },
): SelectionFormatState {
  const inSurface = isRangeInSurface(range, surface)
  const activeRange = inSurface ? range : null

  const bold = isMarkActive(surface, activeRange, 'bold')
  const italic = isMarkActive(surface, activeRange, 'italic')
  const underline = isMarkActive(surface, activeRange, 'underline')
  const strike = isMarkActive(surface, activeRange, 'strike')
  const code = isMarkActive(surface, activeRange, 'code')
  const subscript = isMarkActive(surface, activeRange, 'subscript')
  const superscript = isMarkActive(surface, activeRange, 'superscript')

  const { fontSize, stepBase } = readFontSizeState(surface, activeRange, options.defaultFontSize)
  const fontFamily = readFontFamilyState(surface, activeRange, options.defaultFontFamily ?? DEFAULT_FONT_FAMILY)

  let block: BlockType = 'p'
  let calloutType: CalloutType | null = null
  let list: ListType | null = null
  let align: TextAlign = 'left'
  let link: string | null = null
  let color: string | null = null
  let highlight: string | null = null
  let inTable = false

  if (activeRange) {
    const node = activeRange.startContainer
    const a = findAncestorTag(node, surface, 'A')
    link = a?.getAttribute('href') || null

    const mark = findAncestorTag(node, surface, 'MARK')
    highlight = mark?.getAttribute('data-highlight') || mark?.style.backgroundColor || null

    let cur: Node | null = node.nodeType === 3 ? node.parentNode : node
    while (cur && cur !== surface) {
      if (cur.nodeType === 1) {
        const el = cur as HTMLElement
        if (!color && el.tagName === 'SPAN' && (el.hasAttribute('data-color') || el.style.color)) {
          color = el.getAttribute('data-color') || el.style.color
        }
        if (el.tagName === 'TABLE') inTable = true
        if (el.tagName === 'UL') list = el.getAttribute('data-task-list') === 'true' ? 'task' : 'ul'
        else if (el.tagName === 'OL') list = 'ol'
        if (el.tagName === 'DIV' && el.hasAttribute('data-callout')) {
          block = 'callout'
          calloutType = (el.getAttribute('data-callout') as CalloutType) || 'NOTE'
        }
        else if (block === 'p' && ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE'].includes(el.tagName)) {
          block = el.tagName.toLowerCase() as BlockType
        }
        if (el.style.textAlign && ['left', 'center', 'right', 'justify'].includes(el.style.textAlign)) {
          align = el.style.textAlign as TextAlign
        }
      }
      cur = cur.parentNode
    }
  }

  return {
    bold,
    italic,
    underline,
    strike,
    code,
    subscript,
    superscript,
    block,
    calloutType,
    list,
    align,
    link,
    color,
    highlight,
    fontSize,
    fontSizeStepBase: stepBase,
    fontFamily,
    inTable,
    canUndo: options.canUndo,
    canRedo: options.canRedo,
    isCollapsed: activeRange ? activeRange.collapsed : true,
    fullscreen: Boolean(options.fullscreen),
    sourceView: Boolean(options.sourceView),
  }
}
