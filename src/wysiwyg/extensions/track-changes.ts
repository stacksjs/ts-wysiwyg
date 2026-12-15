import type { WysiwygEditorInstance, WysiwygExtension } from '../types'
import { getSelectionRange, setSelectionRange } from '../dom/transaction'

export interface TrackedChange {
  id: string
  type: 'insert' | 'delete'
  author: string
  text: string
  element: HTMLElement
}

export interface TrackChangesExtensionOptions {
  /** Author stamped on `<ins>` / `<del>` suggestions. Default `'Reviewer'`. */
  author?: string
  /** Start in suggesting mode immediately. Default `false`. */
  enabled?: boolean
  /** Fired whenever suggestions are created, accepted, or rejected. */
  onChange?: (changes: TrackedChange[]) => void
}

export interface TrackChangesExtension extends WysiwygExtension {
  isSuggesting: () => boolean
  setSuggesting: (enabled: boolean) => void
  getChanges: () => TrackedChange[]
  acceptChange: (id: string) => boolean
  rejectChange: (id: string) => boolean
  acceptAll: () => number
  rejectAll: () => number
}

let cid = 0
const nextChangeId = (): string => `chg-${Date.now().toString(36)}-${++cid}`

/**
 * Track Changes / Suggesting Mode extension (Google Docs / CKEditor Premium style).
 * Records insertions as `<ins class="wysiwyg-ins">` and deletions as `<del class="wysiwyg-del">`,
 * with per-change Accept/Reject popover and bulk `acceptAll()` / `rejectAll()`.
 */
export function createTrackChangesExtension(options: TrackChangesExtensionOptions = {}): TrackChangesExtension {
  let editorRef: WysiwygEditorInstance | null = null
  let suggesting = Boolean(options.enabled)
  const author = options.author || 'Reviewer'
  let popover: HTMLDivElement | null = null
  let activeChangeId: string | null = null
  let onClick: ((_e: MouseEvent) => void) | null = null

  const listChanges = (): TrackedChange[] => {
    if (!editorRef) return []
    return Array.from(editorRef.surface.querySelectorAll<HTMLElement>('ins.wysiwyg-ins[data-change-id], del.wysiwyg-del[data-change-id]'))
      .map(el => ({
        id: el.getAttribute('data-change-id') || '',
        type: el.tagName === 'INS' ? 'insert' : 'delete',
        author: el.getAttribute('data-author') || author,
        text: el.textContent || '',
        element: el,
      }))
  }

  const notify = (): void => {
    options.onChange?.(listChanges())
  }

  const emitDom = (): void => {
    editorRef?.surface.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const hidePopover = (): void => {
    activeChangeId = null
    if (popover) popover.hidden = true
  }

  const findChangeEl = (id: string): HTMLElement | null =>
    editorRef?.surface.querySelector<HTMLElement>(`[data-change-id="${id.replace(/"/g, '\\"')}"]`) ?? null

  const acceptChange = (id: string): boolean => {
    const el = findChangeEl(id)
    if (!el) return false
    if (el.tagName === 'INS') el.replaceWith(...Array.from(el.childNodes))
    else el.remove()
    if (activeChangeId === id) hidePopover()
    emitDom()
    notify()
    return true
  }

  const rejectChange = (id: string): boolean => {
    const el = findChangeEl(id)
    if (!el) return false
    if (el.tagName === 'DEL') el.replaceWith(...Array.from(el.childNodes))
    else el.remove()
    if (activeChangeId === id) hidePopover()
    emitDom()
    notify()
    return true
  }

  const resolveAll = (accept: boolean): number => {
    const items = listChanges()
    for (const item of items) {
      if (accept) {
        if (item.type === 'insert') item.element.replaceWith(...Array.from(item.element.childNodes))
        else item.element.remove()
      }
      else {
        if (item.type === 'delete') item.element.replaceWith(...Array.from(item.element.childNodes))
        else item.element.remove()
      }
    }
    hidePopover()
    if (items.length > 0) {
      emitDom()
      notify()
    }
    return items.length
  }

  const wrapDeletion = (editor: WysiwygEditorInstance, range: Range): void => {
    const del = editor.surface.ownerDocument.createElement('del')
    del.className = 'wysiwyg-del'
    del.setAttribute('data-change-id', nextChangeId())
    del.setAttribute('data-author', author)
    del.appendChild(range.extractContents())
    range.insertNode(del)
    const next = editor.surface.ownerDocument.createRange()
    next.setStartBefore(del)
    next.collapse(true)
    setSelectionRange(editor.surface, next)
  }

  const insertSuggestion = (editor: WysiwygEditorInstance, range: Range, text: string): void => {
    const doc = editor.surface.ownerDocument
    if (!range.collapsed) wrapDeletion(editor, range)
    const curIns = (range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer as HTMLElement)?.closest?.('ins.wysiwyg-ins') as HTMLElement | null
    if (curIns && editor.surface.contains(curIns) && curIns.getAttribute('data-author') === author && range.startContainer.nodeType === 3) {
      const tn = range.startContainer as Text
      tn.data = tn.data.slice(0, range.startOffset) + text + tn.data.slice(range.startOffset)
      const next = doc.createRange()
      next.setStart(tn, range.startOffset + text.length)
      next.collapse(true)
      setSelectionRange(editor.surface, next)
    }
    else {
      const ins = doc.createElement('ins')
      ins.className = 'wysiwyg-ins'
      ins.setAttribute('data-change-id', nextChangeId())
      ins.setAttribute('data-author', author)
      const tn = doc.createTextNode(text)
      ins.appendChild(tn)
      range.insertNode(ins)
      const next = doc.createRange()
      next.setStart(tn, tn.data.length)
      next.collapse(true)
      setSelectionRange(editor.surface, next)
    }
    emitDom()
    notify()
  }

  const setSuggesting = (enabled: boolean): void => {
    suggesting = enabled
    editorRef?.root.classList.toggle('is-suggesting', enabled)
  }

  return {
    name: 'trackChanges',
    isSuggesting: () => suggesting,
    setSuggesting,
    getChanges: listChanges,
    acceptChange,
    rejectChange,
    acceptAll: () => resolveAll(true),
    rejectAll: () => resolveAll(false),
    commands: {
      toggleSuggesting: (_e, val) => setSuggesting(typeof val === 'boolean' ? val : !suggesting),
      acceptChange: (_e, id) => { if (typeof id === 'string') acceptChange(id) },
      rejectChange: (_e, id) => { if (typeof id === 'string') rejectChange(id) },
      acceptAllChanges: () => { resolveAll(true) },
      rejectAllChanges: () => { resolveAll(false) },
    },
    onInit(editor) {
      editorRef = editor
      editor.root.classList.toggle('is-suggesting', suggesting)
      const doc = editor.root.ownerDocument
      popover = doc.createElement('div')
      popover.className = 'wysiwyg-change-popover'
      popover.setAttribute('role', 'toolbar')
      popover.setAttribute('aria-label', 'Review suggestion')
      popover.hidden = true

      const mkBtn = (cls: string, act: string, text: string, fn: () => void): HTMLButtonElement => {
        const b = doc.createElement('button')
        b.type = 'button'
        b.className = `wysiwyg-change-btn ${cls}`
        b.setAttribute('data-track-action', act)
        b.textContent = text
        b.addEventListener('mousedown', e => e.preventDefault())
        b.addEventListener('click', fn)
        return b
      }
      popover.append(
        mkBtn('wysiwyg-change-btn--accept', 'accept', '✓ Accept', () => { if (activeChangeId) acceptChange(activeChangeId) }),
        mkBtn('wysiwyg-change-btn--reject', 'reject', '× Reject', () => { if (activeChangeId) rejectChange(activeChangeId) }),
      )
      editor.root.appendChild(popover)

      onClick = (e: MouseEvent) => {
        const target = (e.target as HTMLElement | null)?.closest?.('ins.wysiwyg-ins[data-change-id], del.wysiwyg-del[data-change-id]') as HTMLElement | null
        if (!target || !editor.surface.contains(target) || !popover) {
          hidePopover()
          return
        }
        activeChangeId = target.getAttribute('data-change-id')
        const rootRect = editor.root.getBoundingClientRect()
        const elRect = target.getBoundingClientRect()
        popover.hidden = false
        popover.style.top = `${Math.max(0, Math.round(elRect.top - rootRect.top - 36))}px`
        popover.style.left = `${Math.max(0, Math.round(elRect.left - rootRect.left))}px`
      }
      editor.surface.addEventListener('click', onClick)
    },
    onKeyDown(event, editor) {
      if (!suggesting || event.metaKey || event.ctrlKey || event.altKey) return false
      const range = getSelectionRange(editor.surface)
      if (!range) return false

      if (event.key.length === 1) {
        event.preventDefault()
        insertSuggestion(editor, range, event.key)
        return true
      }

      if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        if (!range.collapsed) {
          wrapDeletion(editor, range)
          emitDom()
          notify()
          return true
        }
        if (range.startContainer.nodeType === 3) {
          const tn = range.startContainer as Text
          const isBack = event.key === 'Backspace'
          if ((isBack && range.startOffset === 0) || (!isBack && range.startOffset >= tn.data.length)) return true
          const delRange = editor.surface.ownerDocument.createRange()
          if (isBack) {
            delRange.setStart(tn, range.startOffset - 1)
            delRange.setEnd(tn, range.startOffset)
          }
          else {
            delRange.setStart(tn, range.startOffset)
            delRange.setEnd(tn, range.startOffset + 1)
          }
          wrapDeletion(editor, delRange)
          emitDom()
          notify()
        }
        return true
      }
      return false
    },
    onPaste(event, editor) {
      if (!suggesting) return false
      const text = event.clipboardData?.getData('text/plain') || ''
      if (!text) return false
      const range = getSelectionRange(editor.surface)
      if (!range) return false
      event.preventDefault()
      insertSuggestion(editor, range, text)
      return true
    },
    onDestroy(editor) {
      if (onClick) editor.surface.removeEventListener('click', onClick)
      popover?.remove()
      editor.root.classList.remove('is-suggesting')
      popover = null
      onClick = null
      editorRef = null
    },
  }
}
