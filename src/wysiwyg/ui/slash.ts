import type { SlashCommandItem, WysiwygEditorInstance, WysiwygLabels } from '../types'
import { findBlockElement, getSelectionRange, setSelectionRange } from '../dom/transaction'
import { ZERO_WIDTH_ANCHOR } from '../../markdown'

export function createDefaultSlashCommands(): SlashCommandItem[] {
  const defs: Array<[string, string, string, string, string, (_e: WysiwygEditorInstance) => void]> = [
    ['h1', 'Heading 1', 'Large section heading', 'title heading h1', 'H1', e => e.setBlock('h1')],
    ['h2', 'Heading 2', 'Medium section heading', 'subtitle heading h2', 'H2', e => e.setBlock('h2')],
    ['h3', 'Heading 3', 'Small section heading', 'heading h3', 'H3', e => e.setBlock('h3')],
    ['h4', 'Heading 4', 'Minor heading', 'heading h4', 'H4', e => e.setBlock('h4')],
    ['p', 'Paragraph', 'Plain body text', 'text paragraph', '¶', e => e.setBlock('p')],
    ['bulletList', 'Bullet List', 'Unordered list', 'ul list bullet', '•', e => e.toggleList('ul')],
    ['orderedList', 'Numbered List', 'Ordered list', 'ol list number', '1.', e => e.toggleList('ol')],
    ['taskList', 'Task Checklist', 'Track tasks with checkboxes', 'todo check task', '☑', e => e.toggleList('task')],
    ['blockquote', 'Blockquote', 'Capture a quote', 'quote blockquote', '❝', e => e.setBlock('blockquote')],
    ['callout-note', 'Callout (Note)', 'Highlighted info box', 'callout note info alert', 'ℹ', e => e.insertCallout('NOTE')],
    ['callout-tip', 'Callout (Tip)', 'Helpful tip box', 'callout tip hint', '✦', e => e.insertCallout('TIP')],
    ['callout-warning', 'Callout (Warning)', 'Warning alert box', 'callout warning caution', '⚠', e => e.insertCallout('WARNING')],
    ['codeBlock', 'Code Block', 'Monospace code snippet', 'code pre snippet', '</>', e => e.insertCodeBlock()],
    ['details', 'Toggle List', 'Collapsible accordion block', 'toggle details accordion collapse', '▸', e => e.insertDetails()],
    ['table', 'Table', 'Insert a 3×3 table', 'table grid', '⊞', e => e.insertTable(3, 3)],
    ['hr', 'Divider', 'Horizontal separator line', 'hr divider line rule', '―', e => e.insertHr()],
  ]
  return defs.map(([id, label, description, kw, icon, action]) => ({ id, label, description, keywords: kw.split(' '), icon, action }))
}

function fuzzyMatch(query: string, item: SlashCommandItem): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  const haystack = [item.id, item.label, item.description || '', ...(item.keywords || [])].join(' ').toLowerCase()
  if (haystack.includes(q)) return true
  // Subsequence fuzzy check
  let qi = 0
  for (let i = 0; i < haystack.length && qi < q.length; i++) {
    if (haystack[i] === q[qi]) qi++
  }
  return qi === q.length
}

/**
 * Notion-style `/` slash command menu in empty or slash-prefixed blocks.
 */
export class SlashCommandMenu {
  private editor: WysiwygEditorInstance
  private commands: SlashCommandItem[]
  private menuEl: HTMLDivElement
  private filtered: SlashCommandItem[] = []
  private activeIndex = 0
  private isOpen = false
  private slashTextNode: Text | null = null
  private slashOffset = 0

  constructor(editor: WysiwygEditorInstance, commands: SlashCommandItem[], labels?: WysiwygLabels['slashMenu']) {
    this.editor = editor
    const overrides = labels?.commands
    this.commands = overrides
      ? commands.map((cmd) => {
          const ov = overrides[cmd.id]
          if (!ov) return cmd
          return typeof ov === 'string'
            ? { ...cmd, label: ov }
            : { ...cmd, label: ov.label ?? cmd.label, description: ov.description ?? cmd.description }
        })
      : commands
    const doc = editor.root.ownerDocument
    this.menuEl = doc.createElement('div')
    this.menuEl.className = 'wysiwyg-slash-menu'
    this.menuEl.setAttribute('role', 'listbox')
    this.menuEl.setAttribute('aria-label', labels?.label || 'Slash commands')
    this.menuEl.hidden = true
    editor.root.appendChild(this.menuEl)
  }

  public get open(): boolean {
    return this.isOpen
  }

  public check(event?: Event): void {
    const inputType = (event as InputEvent | undefined)?.inputType || ''
    if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop') {
      this.close()
      return
    }
    const range = getSelectionRange(this.editor.surface)
    if (!range || !range.collapsed || range.startContainer.nodeType !== 3) {
      this.close()
      return
    }

    const textNode = range.startContainer as Text
    const block = findBlockElement(textNode, this.editor.surface)
    if (block && block.tagName === 'PRE') {
      this.close()
      return
    }

    const before = textNode.data.slice(0, range.startOffset).replaceAll(ZERO_WIDTH_ANCHOR, '')
    const match = /(?:^|\s)\/([a-z0-9_-]*)$/i.exec(before)
    if (!match) {
      this.close()
      return
    }

    const query = match[1] || ''
    this.slashTextNode = textNode
    this.slashOffset = range.startOffset - query.length - 1
    this.filtered = this.commands.filter(item => fuzzyMatch(query, item))

    if (this.filtered.length === 0) {
      this.close()
      return
    }

    this.activeIndex = Math.min(this.activeIndex, this.filtered.length - 1)
    this.isOpen = true
    this.render()
    this.position(range)
  }

  public handleKeyDown(event: KeyboardEvent): boolean {
    if (!this.isOpen) return false
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this.activeIndex = (this.activeIndex + 1) % this.filtered.length
      this.render()
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      this.activeIndex = (this.activeIndex - 1 + this.filtered.length) % this.filtered.length
      this.render()
      return true
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const item = this.filtered[this.activeIndex]
      if (item) this.execute(item)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.close()
      return true
    }
    return false
  }

  private execute(item: SlashCommandItem): void {
    const range = getSelectionRange(this.editor.surface)
    if (this.slashTextNode && this.slashTextNode.isConnected && range) {
      const start = Math.max(0, this.slashOffset)
      const end = Math.min(this.slashTextNode.data.length, range.startOffset)
      const data = this.slashTextNode.data
      this.slashTextNode.data = data.slice(0, start) + data.slice(end)
      const next = this.editor.surface.ownerDocument.createRange()
      next.setStart(this.slashTextNode, start)
      next.collapse(true)
      setSelectionRange(this.editor.surface, next)
    }
    this.close()
    item.action(this.editor)
  }

  private render(): void {
    const doc = this.editor.root.ownerDocument
    this.menuEl.replaceChildren()
    this.menuEl.hidden = false

    this.filtered.forEach((item, index) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-slash-item'
      if (index === this.activeIndex) btn.classList.add('is-active')
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', String(index === this.activeIndex))
      btn.setAttribute('data-slash-id', item.id)

      const icon = doc.createElement('span')
      icon.className = 'wysiwyg-slash-icon'
      icon.textContent = item.icon || '•'

      const body = doc.createElement('span')
      body.className = 'wysiwyg-slash-body'
      const title = doc.createElement('span')
      title.className = 'wysiwyg-slash-label'
      title.textContent = item.label
      body.appendChild(title)

      if (item.description) {
        const desc = doc.createElement('span')
        desc.className = 'wysiwyg-slash-desc'
        desc.textContent = item.description
        body.appendChild(desc)
      }

      btn.append(icon, body)
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        this.execute(item)
      })
      this.menuEl.appendChild(btn)
    })
  }

  private position(range: Range): void {
    const rootRect = this.editor.root.getBoundingClientRect()
    const caretRect = range.getBoundingClientRect()
    const top = caretRect.bottom > 0 ? caretRect.bottom - rootRect.top + 6 : 36
    const left = caretRect.left > 0 ? Math.max(0, caretRect.left - rootRect.left) : 12
    this.menuEl.style.top = `${Math.round(top)}px`
    this.menuEl.style.left = `${Math.round(left)}px`
  }

  public close(): void {
    this.isOpen = false
    this.filtered = []
    this.activeIndex = 0
    this.slashTextNode = null
    this.menuEl.hidden = true
  }

  public destroy(): void {
    this.close()
    this.menuEl.remove()
  }
}
