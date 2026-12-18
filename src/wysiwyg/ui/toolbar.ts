import type {
  BlockType,
  CalloutType,
  CustomToolbarButton,
  FontFamilyOption,
  SelectionFormatState,
  TextAlign,
  ToolbarItemName,
  WysiwygEditorInstance,
  WysiwygLabels,
} from '../types'
import { normalizeUrl } from '../sanitize'

const TEXT_COLORS = ['#111827', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#2563eb', '#7c3aed', '#db2777']
const HIGHLIGHT_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa', '#e9d5ff']
const CALLOUT_TYPES: CalloutType[] = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']

export const DEFAULT_STATIC_TOOLBAR: ToolbarItemName[] = [
  'undo', 'redo', '|',
  'heading', 'fontSize', '|',
  'bold', 'italic', 'underline', 'strike', 'code', '|',
  'color', 'highlight', '|',
  'align', 'link', '|',
  'bulletList', 'orderedList', 'taskList', '|',
  'blockquote', 'callout', 'codeBlock', 'hr', 'table', '|',
  'clearFormat',
]

export const DEFAULT_FLOATING_TOOLBAR: ToolbarItemName[] = [
  'bold', 'italic', 'underline', 'strike', 'code', '|',
  'h2', 'h3', 'blockquote', 'link',
]

interface ToolbarButtonDef {
  label: string
  html: string
  isActive?: (s: SelectionFormatState) => boolean
  isDisabled?: (s: SelectionFormatState) => boolean
  run: (editor: WysiwygEditorInstance, toolbar: WysiwygToolbar) => void
}

const mkHeadingDef = (level: 'h1' | 'h2' | 'h3' | 'h4'): ToolbarButtonDef => ({
  label: `Heading ${level[1]}`,
  html: level.toUpperCase(),
  isActive: s => s.block === level,
  run: e => e.setBlock(level),
})

const BUTTON_DEFS: Record<string, ToolbarButtonDef> = {
  undo: { label: 'Undo', html: '↶', isDisabled: s => !s.canUndo, run: e => e.undo() },
  redo: { label: 'Redo', html: '↷', isDisabled: s => !s.canRedo, run: e => e.redo() },
  bold: { label: 'Bold', html: '<strong>B</strong>', isActive: s => s.bold, run: e => e.toggleBold() },
  italic: { label: 'Italic', html: '<em>I</em>', isActive: s => s.italic, run: e => e.toggleItalic() },
  underline: { label: 'Underline', html: '<u>U</u>', isActive: s => s.underline, run: e => e.toggleUnderline() },
  strike: { label: 'Strikethrough', html: '<s>S</s>', isActive: s => s.strike, run: e => e.toggleStrike() },
  code: { label: 'Inline code', html: '&lt;/&gt;', isActive: s => s.code, run: e => e.toggleCode() },
  subscript: { label: 'Subscript', html: 'X<sub>2</sub>', isActive: s => s.subscript, run: e => e.toggleSubscript() },
  superscript: { label: 'Superscript', html: 'X<sup>2</sup>', isActive: s => s.superscript, run: e => e.toggleSuperscript() },
  h1: mkHeadingDef('h1'),
  h2: mkHeadingDef('h2'),
  h3: mkHeadingDef('h3'),
  h4: mkHeadingDef('h4'),
  bulletList: { label: 'Bullet list', html: '•≡', isActive: s => s.list === 'ul', run: e => e.toggleList('ul') },
  orderedList: { label: 'Numbered list', html: '1≡', isActive: s => s.list === 'ol', run: e => e.toggleList('ol') },
  taskList: { label: 'Task checklist', html: '☑', isActive: s => s.list === 'task', run: e => e.toggleList('task') },
  blockquote: { label: 'Blockquote', html: '❝', isActive: s => s.block === 'blockquote', run: e => e.setBlock('blockquote') },
  details: { label: 'Toggle block', html: '▸', run: e => e.insertDetails() },
  codeBlock: { label: 'Code block', html: '{ }', isActive: s => s.block === 'pre', run: e => e.insertCodeBlock() },
  hr: { label: 'Horizontal rule', html: '―', run: e => e.insertHr() },
  clearFormat: { label: 'Clear formatting', html: 'Tx', run: e => e.clearFormatting() },
  link: { label: 'Link', html: '🔗', isActive: s => Boolean(s.link), run: (_e, tb) => tb.toggleLinkPopover() },
  image: { label: 'Insert image', html: '🖼', run: (_e, tb) => tb.toggleImagePopover() },
  embed: { label: 'Embed video', html: '▶', run: (_e, tb) => tb.toggleEmbedPopover() },
  color: { label: 'Text color', html: 'A', run: (_e, tb) => tb.toggleColorPopover('color') },
  highlight: { label: 'Highlight color', html: '🖍', run: (_e, tb) => tb.toggleColorPopover('highlight') },
  callout: { label: 'Callout block', html: 'ℹ', isActive: s => s.block === 'callout', run: (_e, tb) => tb.toggleCalloutPopover() },
  table: { label: 'Table', html: '⊞', isActive: s => s.inTable, run: (_e, tb) => tb.toggleTablePopover() },
  source: { label: 'Source view', html: '&lt;&gt;', isActive: s => s.sourceView, run: e => e.toggleSourceView() },
  fullscreen: { label: 'Fullscreen', html: '⛶', isActive: s => s.fullscreen, run: e => e.toggleFullscreen() },
}

export interface ToolbarConfig {
  floating: boolean
  items: Array<ToolbarItemName | CustomToolbarButton>
  ariaLabel: string
  fontSizes: readonly number[]
  defaultFontSize: number
  fontFamilies: readonly FontFamilyOption[]
  defaultFontFamily: string
  inlineStyles: boolean
  anchorPreview: boolean
  labels?: WysiwygLabels
  onSaveSelection: () => void
}

/**
 * Accessible static toolbar (Google Docs) & `visualViewport`-aware floating
 * selection bubble (Medium / Notion).
 */
export class WysiwygToolbar {
  public readonly element: HTMLDivElement
  private editor: WysiwygEditorInstance
  private config: ToolbarConfig
  private buttons = new Map<string, { btn: HTMLButtonElement, toggle: boolean, isActive?: (s: SelectionFormatState) => boolean, isDisabled?: (s: SelectionFormatState) => boolean }>()
  private headingSelect: HTMLSelectElement | null = null
  private alignSelect: HTMLSelectElement | null = null
  private fontSizeSelect: HTMLSelectElement | null = null
  private fontSizeDecBtn: HTMLButtonElement | null = null
  private fontSizeIncBtn: HTMLButtonElement | null = null
  private fontFamilySelect: HTMLSelectElement | null = null
  private popoverEl: HTMLDivElement
  private activePopover: 'link' | 'image' | 'embed' | 'color' | 'highlight' | 'callout' | 'table' | null = null
  private previewEl: HTMLDivElement | null = null
  private previewLink: HTMLAnchorElement | null = null
  private lastState: SelectionFormatState | null = null
  private disabled = false
  private readOnly = false
  private cleanupViewport: (() => void) | null = null

  constructor(editor: WysiwygEditorInstance, config: ToolbarConfig) {
    this.editor = editor
    this.config = config
    const doc = editor.root.ownerDocument

    this.element = doc.createElement('div')
    this.element.className = config.floating ? 'wysiwyg-toolbar wysiwyg-toolbar--floating' : 'wysiwyg-toolbar wysiwyg-toolbar--static'
    this.element.setAttribute('role', 'toolbar')
    this.element.setAttribute('aria-label', config.ariaLabel)
    if (config.floating) this.element.hidden = true

    this.popoverEl = doc.createElement('div')
    this.popoverEl.className = 'wysiwyg-popover'
    this.popoverEl.hidden = true

    this.buildItems()
    this.setupRovingTabindex()

    if (config.floating) {
      editor.root.appendChild(this.element)
      this.setupViewportListeners()
    }
    else {
      editor.root.prepend(this.element)
    }
    this.element.appendChild(this.popoverEl)

    if (config.anchorPreview) {
      this.setupAnchorPreview()
    }
  }

  private buildItems(): void {
    const doc = this.editor.root.ownerDocument

    for (const item of this.config.items) {
      if (item === '|') {
        const sep = doc.createElement('span')
        sep.className = 'wysiwyg-toolbar-sep'
        sep.setAttribute('role', 'separator')
        sep.setAttribute('aria-orientation', 'vertical')
        this.element.appendChild(sep)
        continue
      }

      if (typeof item === 'object') {
        const btn = this.createButton(item.name, item.label, item.icon || item.label, Boolean(item.toggle), () => item.action(this.editor))
        this.buttons.set(item.name, { btn, toggle: Boolean(item.toggle), isActive: item.isActive })
        this.element.appendChild(btn)
        continue
      }

      if (item === 'heading' || item === 'align') {
        const isHeading = item === 'heading'
        const hl = this.config.labels?.heading
        const al = this.config.labels?.align
        const select = doc.createElement('select')
        select.className = 'wysiwyg-toolbar-select'
        select.setAttribute('aria-label', isHeading ? (hl?.label || 'Text style') : (al?.label || 'Text alignment'))
        select.setAttribute('data-action', item)
        const opts: Array<[string, string]> = isHeading
          ? [
              ['p', hl?.p || 'Normal'],
              ['h1', hl?.h1 || 'Heading 1'],
              ['h2', hl?.h2 || 'Heading 2'],
              ['h3', hl?.h3 || 'Heading 3'],
              ['h4', hl?.h4 || 'Heading 4'],
            ]
          : [
              ['left', al?.left || 'Align left'],
              ['center', al?.center || 'Align center'],
              ['right', al?.right || 'Align right'],
              ['justify', al?.justify || 'Justify'],
            ]
        for (const [val, text] of opts) {
          const opt = doc.createElement('option')
          opt.value = val
          opt.textContent = text
          select.appendChild(opt)
        }
        select.addEventListener('mousedown', () => this.config.onSaveSelection())
        select.addEventListener('change', () => {
          if (isHeading) this.editor.setBlock(select.value as BlockType)
          else this.editor.setAlign(select.value as TextAlign)
        })
        if (isHeading) this.headingSelect = select
        else this.alignSelect = select
        this.element.appendChild(select)
        continue
      }

      if (item === 'fontFamily') {
        const ffLabels = this.config.labels?.fontFamily
        const familyLabel = ffLabels?.label || 'Font family'
        const select = doc.createElement('select')
        select.className = 'wysiwyg-fontfamily-select'
        select.setAttribute('data-fontfamily-select', '')
        select.setAttribute('aria-label', familyLabel)
        select.title = familyLabel

        const mixed = doc.createElement('option')
        mixed.value = ''
        mixed.textContent = '—'
        mixed.hidden = true
        mixed.disabled = true
        select.appendChild(mixed)

        for (const font of this.config.fontFamilies) {
          const opt = doc.createElement('option')
          opt.value = font.id
          opt.textContent = ffLabels?.options?.[font.id] ?? font.label
          opt.setAttribute('data-font-family', font.id)
          if (this.config.inlineStyles && font.stack) opt.style.fontFamily = font.stack
          if (font.id === this.config.defaultFontFamily) opt.selected = true
          select.appendChild(opt)
        }

        select.addEventListener('mousedown', () => this.config.onSaveSelection())
        select.addEventListener('change', () => {
          if (select.value) this.editor.setFontFamily(select.value)
        })

        this.fontFamilySelect = select
        this.element.appendChild(select)
        continue
      }

      if (item === 'fontSize') {
        const fsLabels = this.config.labels?.fontSize
        const decLabel = fsLabels?.decrease || 'Decrease font size'
        const sizeLabel = fsLabels?.label || 'Font size'
        const incLabel = fsLabels?.increase || 'Increase font size'
        const group = doc.createElement('div')
        group.className = 'wysiwyg-fontsize-group'
        group.setAttribute('data-fontsize-group', '')

        const makeStepBtn = (delta: -1 | 1, label: string, glyph: string): HTMLButtonElement => {
          const b = doc.createElement('button')
          b.type = 'button'
          b.className = 'wysiwyg-fontsize-btn wysiwyg-toolbar-btn'
          b.setAttribute('data-fontsize-step', String(delta))
          b.setAttribute('aria-label', label)
          b.title = label
          b.textContent = glyph
          b.addEventListener('mousedown', e => e.preventDefault())
          b.addEventListener('click', () => this.editor.stepFontSize(delta))
          return b
        }

        const dec = makeStepBtn(-1, decLabel, '−')
        const select = doc.createElement('select')
        select.className = 'wysiwyg-fontsize-select'
        select.setAttribute('data-fontsize-select', '')
        select.setAttribute('aria-label', sizeLabel)
        select.title = sizeLabel

        const mixed = doc.createElement('option')
        mixed.value = ''
        mixed.textContent = '—'
        mixed.hidden = true
        mixed.disabled = true
        select.appendChild(mixed)

        for (const size of this.config.fontSizes) {
          const opt = doc.createElement('option')
          opt.value = String(size)
          opt.textContent = String(size)
          if (size === this.config.defaultFontSize) opt.selected = true
          select.appendChild(opt)
        }

        select.addEventListener('mousedown', () => this.config.onSaveSelection())
        select.addEventListener('change', () => {
          const n = Number(select.value)
          if (Number.isFinite(n) && n > 0) this.editor.setFontSize(n)
        })

        const inc = makeStepBtn(1, incLabel, '+')

        this.fontSizeDecBtn = dec
        this.fontSizeSelect = select
        this.fontSizeIncBtn = inc
        group.append(dec, select, inc)
        this.element.appendChild(group)
        continue
      }

      const def = BUTTON_DEFS[item]
      if (!def) continue
      const label = this.config.labels?.buttons?.[item] ?? def.label
      const isToggle = Boolean(def.isActive)
      const btn = this.createButton(item, label, def.html, isToggle, () => def.run(this.editor, this))
      this.buttons.set(item, { btn, toggle: isToggle, isActive: def.isActive, isDisabled: def.isDisabled })
      this.element.appendChild(btn)
    }
  }

  private createButton(
    name: string,
    label: string,
    html: string,
    toggle: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const doc = this.editor.root.ownerDocument
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'wysiwyg-toolbar-btn'
    btn.setAttribute('data-action', name)
    btn.setAttribute('aria-label', label)
    btn.title = label
    if (toggle) btn.setAttribute('aria-pressed', 'false')
    btn.innerHTML = html
    // Never blur the editor surface on button mousedown
    btn.addEventListener('mousedown', (event) => {
      event.preventDefault()
    })
    btn.addEventListener('click', (event) => {
      event.preventDefault()
      if (!this.disabled && !this.readOnly) onClick()
    })
    return btn
  }

  private setupRovingTabindex(): void {
    const controls = (): HTMLElement[] =>
      Array.from(this.element.querySelectorAll<HTMLElement>('.wysiwyg-toolbar-btn, .wysiwyg-toolbar-select, .wysiwyg-fontsize-select, .wysiwyg-fontfamily-select'))
        .filter(el => !el.closest('.wysiwyg-popover'))

    const list = controls()
    list.forEach((el, idx) => {
      el.tabIndex = idx === 0 ? 0 : -1
    })

    this.element.addEventListener('keydown', (event) => {
      if ((event.target as HTMLElement)?.closest('.wysiwyg-popover')) return
      const items = controls().filter(el => !(el as HTMLButtonElement).disabled)
      if (items.length === 0) return
      const target = (event.target === this.element ? this.editor.root.ownerDocument.activeElement : event.target) as HTMLElement
      const current = items.indexOf(target)
      if (current === -1) return

      let nextIndex = -1
      if (event.key === 'ArrowRight') nextIndex = (current + 1) % items.length
      else if (event.key === 'ArrowLeft') nextIndex = (current - 1 + items.length) % items.length
      else if (event.key === 'Home') nextIndex = 0
      else if (event.key === 'End') nextIndex = items.length - 1

      if (nextIndex !== -1) {
        event.preventDefault()
        items.forEach((el, i) => {
          el.tabIndex = i === nextIndex ? 0 : -1
        })
        items[nextIndex]!.focus()
      }
    })
  }

  private setupViewportListeners(): void {
    const win = this.editor.root.ownerDocument.defaultView
    if (!win) return

    const reposition = (): void => {
      if (!this.element.hidden) this.positionFloating()
    }

    const onTouchEnd = (): void => {
      setTimeout(() => this.updateFloatingVisibility(), 10)
    }

    win.addEventListener('resize', reposition, { passive: true })
    win.addEventListener('scroll', reposition, { passive: true })
    this.editor.surface.addEventListener('touchend', onTouchEnd, { passive: true })
    win.visualViewport?.addEventListener('resize', reposition)
    win.visualViewport?.addEventListener('scroll', reposition)

    this.cleanupViewport = () => {
      win.removeEventListener('resize', reposition)
      win.removeEventListener('scroll', reposition)
      this.editor.surface.removeEventListener('touchend', onTouchEnd)
      win.visualViewport?.removeEventListener('resize', reposition)
      win.visualViewport?.removeEventListener('scroll', reposition)
    }
  }

  private setupAnchorPreview(): void {
    const doc = this.editor.root.ownerDocument
    const preview = doc.createElement('div')
    preview.className = 'wysiwyg-anchor-preview'
    preview.hidden = true

    const anchor = doc.createElement('a')
    anchor.className = 'wysiwyg-anchor-preview-link'
    anchor.target = '_blank'
    anchor.rel = 'noopener noreferrer'
    preview.appendChild(anchor)

    this.previewEl = preview
    this.previewLink = anchor
    this.editor.root.appendChild(preview)

    let hideTimer: ReturnType<typeof setTimeout> | null = null
    const cancelHide = (): void => {
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = null
      }
    }
    const scheduleHide = (): void => {
      cancelHide()
      hideTimer = setTimeout(() => {
        preview.hidden = true
      }, 200)
    }

    this.editor.surface.addEventListener('mouseover', (event) => {
      const a = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !this.editor.surface.contains(a)) return
      cancelHide()
      const href = a.getAttribute('href') || ''
      anchor.href = href
      anchor.textContent = href
      preview.hidden = false
      const rootRect = this.editor.root.getBoundingClientRect()
      const linkRect = a.getBoundingClientRect()
      preview.style.top = `${Math.round(linkRect.bottom - rootRect.top + 6)}px`
      preview.style.left = `${Math.max(0, Math.round(linkRect.left - rootRect.left))}px`
    })

    this.editor.surface.addEventListener('mouseout', (event) => {
      if ((event.target as Element | null)?.closest?.('a[href]')) scheduleHide()
    })
    preview.addEventListener('mouseenter', cancelHide)
    preview.addEventListener('mouseleave', scheduleHide)
  }

  public syncState(state: SelectionFormatState): void {
    this.lastState = state
    const locked = this.disabled || this.readOnly

    for (const entry of this.buttons.values()) {
      const active = entry.isActive ? entry.isActive(state) : false
      if (entry.toggle) {
        entry.btn.setAttribute('aria-pressed', String(active))
      }
      entry.btn.classList.toggle('is-active', active)
      entry.btn.disabled = locked || Boolean(entry.isDisabled?.(state))
    }

    if (this.headingSelect) {
      const valid = ['p', 'h1', 'h2', 'h3', 'h4'].includes(state.block) ? state.block : 'p'
      this.headingSelect.value = valid
      this.headingSelect.disabled = locked
    }

    if (this.alignSelect) {
      this.alignSelect.value = state.align
      this.alignSelect.disabled = locked
    }

    if (this.fontFamilySelect) {
      this.fontFamilySelect.value = state.fontFamily ?? ''
      if (state.fontFamily) this.fontFamilySelect.setAttribute('data-font-family', state.fontFamily)
      else this.fontFamilySelect.removeAttribute('data-font-family')
      this.fontFamilySelect.disabled = locked
    }

    if (this.fontSizeSelect) {
      this.fontSizeSelect.value = state.fontSize !== null ? String(state.fontSize) : ''
      this.fontSizeSelect.disabled = locked
      const idx = this.config.fontSizes.indexOf(state.fontSizeStepBase)
      if (this.fontSizeDecBtn) {
        this.fontSizeDecBtn.disabled = locked || (state.fontSize !== null && idx <= 0)
      }
      if (this.fontSizeIncBtn) {
        this.fontSizeIncBtn.disabled = locked || (state.fontSize !== null && idx >= this.config.fontSizes.length - 1)
      }
    }

    if (this.config.floating) {
      this.updateFloatingVisibility()
    }
  }

  public updateFloatingVisibility(): void {
    if (!this.config.floating) return
    if (this.disabled || this.readOnly) {
      this.element.hidden = true
      return
    }

    const win = this.editor.root.ownerDocument.defaultView
    const sel = win?.getSelection()
    const hasSelection = Boolean(
      sel
      && sel.rangeCount > 0
      && !sel.getRangeAt(0).collapsed
      && this.editor.surface.contains(sel.getRangeAt(0).commonAncestorContainer),
    )

    if (!hasSelection && !this.activePopover) {
      this.element.hidden = true
      return
    }

    this.element.hidden = false
    this.positionFloating()
  }

  public positionFloating(): void {
    const win = this.editor.root.ownerDocument.defaultView
    const sel = win?.getSelection()
    if (!sel || sel.rangeCount === 0) return

    const range = sel.getRangeAt(0)
    const rect = range.getBoundingClientRect()
    const rootRect = this.editor.root.getBoundingClientRect()
    const vv = win?.visualViewport
    const vpWidth = vv?.width ?? win?.innerWidth ?? 1024
    const vpTop = vv?.offsetTop ?? 0
    const vpLeft = vv?.offsetLeft ?? 0

    const tbRect = this.element.getBoundingClientRect()
    const tbWidth = tbRect.width || 280
    const tbHeight = tbRect.height || 40
    const pad = 8

    // Prefer above selection; flip below if near top of visualViewport
    const spaceAbove = rect.top - vpTop
    const placeBelow = spaceAbove < tbHeight + pad * 2
    const topViewport = placeBelow ? rect.bottom + pad : rect.top - tbHeight - pad
    const desiredLeftViewport = rect.left + rect.width / 2 - tbWidth / 2
    const clampedLeftViewport = Math.max(vpLeft + pad, Math.min(desiredLeftViewport, vpLeft + vpWidth - tbWidth - pad))

    this.element.classList.toggle('is-below', placeBelow)
    this.element.style.top = `${Math.round(topViewport - rootRect.top)}px`
    this.element.style.left = `${Math.round(clampedLeftViewport - rootRect.left)}px`
  }

  public setReadOnly(readOnly: boolean): void {
    this.readOnly = readOnly
    if (this.lastState) this.syncState(this.lastState)
  }

  public setDisabled(disabled: boolean): void {
    this.disabled = disabled
    if (this.lastState) this.syncState(this.lastState)
  }

  public closePopover(): void {
    this.activePopover = null
    this.popoverEl.hidden = true
    this.popoverEl.replaceChildren()
  }

  private openPopover(kind: NonNullable<WysiwygToolbar['activePopover']>): Document | null {
    if (this.activePopover === kind) {
      this.closePopover()
      return null
    }
    this.config.onSaveSelection()
    this.activePopover = kind
    this.popoverEl.replaceChildren()
    this.popoverEl.hidden = false
    return this.editor.root.ownerDocument
  }

  private createPopBtn(doc: Document, text: string, onClick: () => void, primary = false, preventMouseDown = false): HTMLButtonElement {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = primary ? 'wysiwyg-popover-btn wysiwyg-popover-btn--primary' : 'wysiwyg-popover-btn'
    btn.textContent = text
    if (preventMouseDown) btn.addEventListener('mousedown', e => e.preventDefault())
    btn.addEventListener('click', onClick)
    return btn
  }

  private createPopInput(doc: Document, type: string, placeholder: string, ariaLabel: string, onEnter: () => void): HTMLInputElement {
    const input = doc.createElement('input')
    input.type = type
    input.className = 'wysiwyg-popover-input'
    input.placeholder = placeholder
    input.setAttribute('aria-label', ariaLabel)
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        onEnter()
      }
      else if (e.key === 'Escape') {
        e.preventDefault()
        this.closePopover()
        this.editor.focus()
      }
    })
    return input
  }

  public toggleLinkPopover(): void {
    const doc = this.openPopover('link')
    if (!doc) return
    const lp = this.config.labels?.linkPopover
    const commit = (): void => {
      const normalized = normalizeUrl(input.value)
      if (normalized) this.editor.setLink(normalized, true)
      else if (!input.value.trim()) this.editor.removeLink()
      this.closePopover()
    }
    const input = this.createPopInput(doc, 'url', lp?.placeholder || 'https://example.com', lp?.urlLabel || 'Link URL', commit)
    input.value = this.lastState?.link || ''
    this.popoverEl.append(input, this.createPopBtn(doc, lp?.apply || 'Apply', commit, true))
    if (this.lastState?.link) {
      this.popoverEl.appendChild(this.createPopBtn(doc, lp?.unlink || 'Unlink', () => {
        this.editor.removeLink()
        this.closePopover()
      }))
    }
    const cancelBtn = this.createPopBtn(doc, '×', () => this.closePopover())
    cancelBtn.setAttribute('aria-label', lp?.close || 'Close link popover')
    this.popoverEl.appendChild(cancelBtn)
    input.focus()
  }

  public toggleColorPopover(kind: 'color' | 'highlight'): void {
    const doc = this.openPopover(kind)
    if (!doc) return
    const colors = kind === 'color' ? TEXT_COLORS : HIGHLIGHT_COLORS
    const grid = doc.createElement('div')
    grid.className = 'wysiwyg-swatch-grid'
    for (const c of colors) {
      const swatch = doc.createElement('button')
      swatch.type = 'button'
      swatch.className = 'wysiwyg-swatch'
      swatch.style.backgroundColor = c
      swatch.setAttribute('aria-label', `${kind === 'color' ? 'Text color' : 'Highlight'} ${c}`)
      swatch.addEventListener('mousedown', e => e.preventDefault())
      swatch.addEventListener('click', () => {
        if (kind === 'color') this.editor.setColor(c)
        else this.editor.setHighlight(c)
        this.closePopover()
      })
      grid.appendChild(swatch)
    }
    this.popoverEl.append(grid, this.createPopBtn(doc, 'Reset', () => {
      if (kind === 'color') this.editor.setColor(null)
      else this.editor.setHighlight(null)
      this.closePopover()
    }, false, true))
  }

  public toggleCalloutPopover(): void {
    const doc = this.openPopover('callout')
    if (!doc) return
    for (const ct of CALLOUT_TYPES) {
      this.popoverEl.appendChild(this.createPopBtn(doc, ct, () => {
        this.editor.insertCallout(ct)
        this.closePopover()
      }, false, true))
    }
  }

  public toggleTablePopover(): void {
    const doc = this.openPopover('table')
    if (!doc) return
    if (!this.lastState?.inTable) {
      this.popoverEl.appendChild(this.createPopBtn(doc, 'Insert 3×3 Table', () => {
        this.editor.insertTable(3, 3)
        this.closePopover()
      }, true, true))
      return
    }
    const actions: Array<[string, Parameters<WysiwygEditorInstance['tableAction']>[0]]> = [
      ['+ Row', 'addRowAfter'],
      ['− Row', 'deleteRow'],
      ['+ Col', 'addColAfter'],
      ['− Col', 'deleteCol'],
      ['Delete', 'deleteTable'],
    ]
    for (const [label, act] of actions) {
      this.popoverEl.appendChild(this.createPopBtn(doc, label, () => {
        this.editor.tableAction(act)
        this.closePopover()
      }, false, true))
    }
  }

  public toggleImagePopover(): void {
    const doc = this.openPopover('image')
    if (!doc) return
    const commit = (): void => {
      if (srcInput.value.trim()) {
        this.editor.insertImage({ src: srcInput.value.trim(), alt: altInput.value.trim() || undefined })
      }
      this.closePopover()
    }
    const srcInput = this.createPopInput(doc, 'url', 'Image URL (https://...)', 'Image URL', commit)
    const altInput = this.createPopInput(doc, 'text', 'Alt text', 'Image alt text', commit)
    this.popoverEl.append(srcInput, altInput, this.createPopBtn(doc, 'Insert', commit, true))
    srcInput.focus()
  }

  public toggleEmbedPopover(): void {
    const doc = this.openPopover('embed')
    if (!doc) return
    const commit = (): void => {
      if (input.value.trim()) this.editor.insertEmbed(input.value.trim())
      this.closePopover()
    }
    const input = this.createPopInput(doc, 'url', 'YouTube, Vimeo, Loom, or MP4 URL', 'Embed URL', commit)
    this.popoverEl.append(input, this.createPopBtn(doc, 'Embed', commit, true))
    input.focus()
  }

  public destroy(): void {
    this.cleanupViewport?.()
    this.previewEl?.remove()
    this.element.remove()
  }
}
