import type { SelectionFormatState, TableAction, WysiwygEditorInstance, WysiwygExtension } from '../types'
import { findAncestorTag, getSelectionRange } from '../dom/transaction'

const TABLE_ACTIONS: Array<[string, string, TableAction]> = [
  ['+ Row ↑', 'Add row above', 'addRowBefore'],
  ['+ Row ↓', 'Add row below', 'addRowAfter'],
  ['− Row', 'Delete row', 'deleteRow'],
  ['+ Col ←', 'Add column left', 'addColBefore'],
  ['+ Col →', 'Add column right', 'addColAfter'],
  ['− Col', 'Delete column', 'deleteCol'],
  ['Delete', 'Delete table', 'deleteTable'],
]

/**
 * Contextual floating toolbar shown above the active `<table>` whenever the
 * selection is inside a table cell.
 */
export function createTableToolbarExtension(): WysiwygExtension {
  let bar: HTMLDivElement | null = null

  return {
    name: 'tableToolbar',
    onInit(editor: WysiwygEditorInstance) {
      const doc = editor.root.ownerDocument
      bar = doc.createElement('div')
      bar.className = 'wysiwyg-table-bar'
      bar.setAttribute('role', 'toolbar')
      bar.setAttribute('aria-label', 'Table controls')
      bar.hidden = true

      for (const [text, label, action] of TABLE_ACTIONS) {
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = 'wysiwyg-table-bar-btn'
        btn.setAttribute('data-table-action', action)
        btn.setAttribute('aria-label', label)
        btn.title = label
        btn.textContent = text
        btn.addEventListener('mousedown', e => e.preventDefault())
        btn.addEventListener('click', () => {
          editor.tableAction(action)
        })
        bar.appendChild(btn)
      }

      editor.root.appendChild(bar)
    },
    onSelectionChange(state: SelectionFormatState, editor: WysiwygEditorInstance) {
      if (!bar) return
      if (!state.inTable) {
        bar.hidden = true
        return
      }
      const range = getSelectionRange(editor.surface)
      const table = findAncestorTag(range?.startContainer ?? null, editor.surface, 'TABLE')
      if (!table) {
        bar.hidden = true
        return
      }
      const rootRect = editor.root.getBoundingClientRect()
      const tableRect = table.getBoundingClientRect()
      bar.hidden = false
      bar.style.top = `${Math.max(0, Math.round(tableRect.top - rootRect.top - 36))}px`
      bar.style.left = `${Math.max(0, Math.round(tableRect.left - rootRect.left))}px`
    },
    onDestroy() {
      bar?.remove()
      bar = null
    },
  }
}
