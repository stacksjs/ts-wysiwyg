import type { SelectionFormatState, TocItem, WysiwygEditorInstance, WysiwygExtension } from '../types'
import { getSelectionRange, setSelectionRange } from '../dom/transaction'

// ---------------------------------------------------------------------------
// 1. Word Count / Reading Time / Max-Length Footer Status Bar
// ---------------------------------------------------------------------------

export interface StatusBarOptions {
  /** Optional character budget shown as `N / maxLength` with warning state. */
  maxLength?: number
  /** Show active block tag indicator (`P`, `H2`, `BLOCKQUOTE`). Default `true`. */
  showBlock?: boolean
}

/**
 * Footer Status Bar extension displaying live word count, character count,
 * reading time, optional character limit indicator, and active block tag.
 */
export function createStatusBarExtension(options: StatusBarOptions = {}): WysiwygExtension {
  let bar: HTMLDivElement | null = null
  let metricsEl: HTMLSpanElement | null = null
  let blockEl: HTMLSpanElement | null = null

  const update = (editor: WysiwygEditorInstance, block?: string): void => {
    if (!bar || !metricsEl) return
    const stats = editor.getStats()
    const chars = options.maxLength ? `${stats.characters} / ${options.maxLength} chars` : `${stats.characters} chars`
    const mins = stats.readingTimeMinutes > 0 ? ` · ${stats.readingTimeMinutes} min read` : ''
    metricsEl.textContent = `${stats.words} ${stats.words === 1 ? 'word' : 'words'} · ${chars}${mins}`
    if (options.maxLength) {
      bar.classList.toggle('is-near-limit', stats.characters >= options.maxLength * 0.9 && stats.characters <= options.maxLength)
      bar.classList.toggle('is-over-limit', stats.characters > options.maxLength)
    }
    if (blockEl && block) blockEl.textContent = block.toUpperCase()
  }

  return {
    name: 'statusBar',
    onInit(editor) {
      const doc = editor.root.ownerDocument
      bar = doc.createElement('div')
      bar.className = 'wysiwyg-status-bar'
      bar.setAttribute('role', 'status')
      bar.setAttribute('aria-live', 'polite')

      metricsEl = doc.createElement('span')
      metricsEl.className = 'wysiwyg-status-metrics'
      bar.appendChild(metricsEl)

      if (options.showBlock !== false) {
        blockEl = doc.createElement('span')
        blockEl.className = 'wysiwyg-status-block'
        bar.appendChild(blockEl)
      }

      editor.root.appendChild(bar)
      update(editor, editor.getFormatState().block)
    },
    onInput(editor) {
      update(editor)
    },
    onSelectionChange(state: SelectionFormatState, editor) {
      update(editor, state.block)
    },
    onDestroy() {
      bar?.remove()
      bar = null
      metricsEl = null
      blockEl = null
    },
  }
}

// ---------------------------------------------------------------------------
// 2. Live Clickable Table of Contents Outline Widget
// ---------------------------------------------------------------------------

export interface TocWidgetOptions {
  /** Target container to mount the ToC panel into. Defaults to appending inside `editor.root`. */
  mountTo?: HTMLElement
  /** Heading label above the list. Default `'Outline'`. */
  title?: string
  /** Message shown when the document has no headings. Default `'No headings yet'`. */
  emptyText?: string
}

/**
 * Live Table of Contents Outline widget (Tiptap Pro TableOfContents style)
 * that syncs with `editor.getToc()` and jumps to clicked headings.
 */
export function createTocWidgetExtension(options: TocWidgetOptions = {}): WysiwygExtension {
  let nav: HTMLElement | null = null
  let list: HTMLUListElement | null = null
  let lastKey = ''

  const render = (editor: WysiwygEditorInstance): void => {
    if (!nav || !list) return
    const items: TocItem[] = editor.getToc()
    const key = items.map(i => `${i.level}:${i.id}:${i.text}`).join('|')
    if (key === lastKey && list.childNodes.length > 0) return
    lastKey = key

    const doc = editor.root.ownerDocument
    list.replaceChildren()
    if (items.length === 0) {
      const li = doc.createElement('li')
      li.className = 'wysiwyg-toc-empty'
      li.textContent = options.emptyText || 'No headings yet'
      list.appendChild(li)
      return
    }
    for (const item of items) {
      const li = doc.createElement('li')
      li.className = `wysiwyg-toc-item wysiwyg-toc-level-${item.level}`
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-toc-link'
      btn.setAttribute('data-toc-id', item.id)
      btn.textContent = item.text
      btn.addEventListener('click', () => {
        item.element.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
        const r = doc.createRange()
        r.selectNodeContents(item.element)
        r.collapse(true)
        setSelectionRange(editor.surface, r)
      })
      li.appendChild(btn)
      list.appendChild(li)
    }
  }

  return {
    name: 'tocWidget',
    onInit(editor) {
      const doc = editor.root.ownerDocument
      nav = doc.createElement('nav')
      nav.className = 'wysiwyg-toc'
      nav.setAttribute('aria-label', options.title || 'Outline')

      const heading = doc.createElement('div')
      heading.className = 'wysiwyg-toc-title'
      heading.textContent = options.title || 'Outline'

      list = doc.createElement('ul')
      list.className = 'wysiwyg-toc-list'
      nav.append(heading, list)
      const target = options.mountTo || editor.root
      target.appendChild(nav)
      render(editor)
    },
    onInput(editor) {
      render(editor)
    },
    onSelectionChange(_state, editor) {
      render(editor)
    },
    onDestroy() {
      nav?.remove()
      nav = null
      list = null
      lastKey = ''
    },
  }
}

// ---------------------------------------------------------------------------
// 3. Inline & Block LaTeX Math Extension (Pluggable KaTeX / MathJax Renderer)
// ---------------------------------------------------------------------------

export interface MathExtensionOptions {
  /**
   * Optional LaTeX renderer hook (e.g. `(tex, display) => katex.renderToString(tex, { displayMode: display })`).
   * Defaults to clean formatted monospace text with zero dependencies.
   */
  renderLatex?: (latex: string, displayMode: boolean) => string
}

/**
 * Inline & Display Math extension (Tiptap Pro Mathematics style) with a
 * pluggable `renderLatex` hook (KaTeX / MathJax) and click-to-edit popover.
 */
export function createMathExtension(options: MathExtensionOptions = {}): WysiwygExtension {
  let popover: HTMLDivElement | null = null
  let input: HTMLInputElement | null = null
  let editingNode: HTMLElement | null = null
  let onClick: ((e: MouseEvent) => void) | null = null

  const renderNode = (el: HTMLElement, latex: string, displayMode: boolean): void => {
    el.setAttribute('data-latex', latex)
    if (options.renderLatex) {
      el.innerHTML = options.renderLatex(latex, displayMode)
    }
    else {
      el.textContent = displayMode ? `$$ ${latex} $$` : `$${latex}$`
    }
  }

  const insertMath = (editor: WysiwygEditorInstance, latex: string = 'E = mc^2', displayMode: boolean = false): void => {
    const doc = editor.surface.ownerDocument
    editor.focus()
    const range = getSelectionRange(editor.surface)
    if (!range) return

    const el = doc.createElement(displayMode ? 'div' : 'span')
    el.className = displayMode ? 'wysiwyg-math-block' : 'wysiwyg-math'
    el.setAttribute('contenteditable', 'false')
    renderNode(el, latex, displayMode)

    range.deleteContents()
    if (displayMode) {
      const p = doc.createElement('p')
      p.appendChild(doc.createElement('br'))
      editor.surface.append(el, p)
    }
    else {
      const space = doc.createTextNode(' ')
      range.insertNode(space)
      range.insertNode(el)
      const next = doc.createRange()
      next.setStart(space, 1)
      next.collapse(true)
      setSelectionRange(editor.surface, next)
    }
    editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
  }

  return {
    name: 'math',
    commands: {
      insertMath: (editor, val) => {
        if (typeof val === 'string') insertMath(editor, val, false)
        else if (val && typeof val === 'object') {
          const v = val as { latex?: string, display?: boolean }
          insertMath(editor, v.latex || 'E = mc^2', Boolean(v.display))
        }
        else {
          insertMath(editor, 'E = mc^2', false)
        }
      },
    },
    slashCommands: [
      { id: 'math', label: 'Math Formula', description: 'Insert LaTeX equation block', keywords: ['math', 'latex', 'katex', 'equation'], icon: '∑', action: e => insertMath(e, 'E = mc^2', true) },
    ],
    onInit(editor) {
      const doc = editor.root.ownerDocument
      popover = doc.createElement('div')
      popover.className = 'wysiwyg-math-popover'
      popover.hidden = true

      input = doc.createElement('input')
      input.type = 'text'
      input.className = 'wysiwyg-popover-input'
      input.placeholder = 'LaTeX expression (e.g. \\frac{a}{b})'
      input.setAttribute('aria-label', 'LaTeX expression')

      const apply = (): void => {
        if (editingNode && input) {
          const display = editingNode.classList.contains('wysiwyg-math-block')
          renderNode(editingNode, input.value.trim() || 'x', display)
          editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
        }
        editingNode = null
        if (popover) popover.hidden = true
      }

      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-popover-btn wysiwyg-popover-btn--primary'
      btn.textContent = 'Update'
      btn.addEventListener('click', apply)

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          apply()
        }
        else if (e.key === 'Escape') {
          e.preventDefault()
          editingNode = null
          if (popover) popover.hidden = true
        }
      })

      popover.append(input, btn)
      editor.root.appendChild(popover)

      onClick = (e: MouseEvent) => {
        const node = (e.target as HTMLElement | null)?.closest?.('.wysiwyg-math, .wysiwyg-math-block') as HTMLElement | null
        if (!node || !editor.surface.contains(node) || !popover || !input) return
        editingNode = node
        input.value = node.getAttribute('data-latex') || ''
        const rootRect = editor.root.getBoundingClientRect()
        const rect = node.getBoundingClientRect()
        popover.hidden = false
        popover.style.top = `${Math.max(0, Math.round(rect.bottom - rootRect.top + 6))}px`
        popover.style.left = `${Math.max(0, Math.round(rect.left - rootRect.left))}px`
        input.focus()
      }
      editor.surface.addEventListener('click', onClick)
    },
    onDestroy(editor) {
      if (onClick) editor.surface.removeEventListener('click', onClick)
      popover?.remove()
      popover = null
      input = null
      editingNode = null
      onClick = null
    },
  }
}
