import type { WysiwygEditorInstance, WysiwygExtension } from '../types'

function findTopLevelBlock(node: Node | null, surface: HTMLElement): HTMLElement | null {
  let cur: Node | null = node
  while (cur && cur.parentNode !== surface) {
    cur = cur.parentNode
  }
  return cur && cur.nodeType === 1 ? (cur as HTMLElement) : null
}

/**
 * Notion / Tiptap Pro–style `⋮⋮` block drag-and-drop handle with a block action
 * menu (Move up, Move down, Duplicate, Delete).
 */
export function createDragHandleExtension(): WysiwygExtension {
  return {
    name: 'dragHandle',
    onInit(editor: WysiwygEditorInstance) {
      const doc = editor.root.ownerDocument
      const wrap = doc.createElement('div')
      wrap.className = 'wysiwyg-drag-handle'
      wrap.hidden = true

      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'wysiwyg-drag-handle-btn'
      btn.setAttribute('aria-label', 'Drag or open block menu')
      btn.setAttribute('aria-expanded', 'false')
      btn.draggable = true
      btn.textContent = '⋮⋮'

      const menu = doc.createElement('div')
      menu.className = 'wysiwyg-drag-menu'
      menu.setAttribute('role', 'menu')
      menu.hidden = true

      let activeBlock: HTMLElement | null = null
      let draggedBlock: HTMLElement | null = null
      let menuOpen = false

      const closeMenu = (): void => {
        menuOpen = false
        menu.hidden = true
        btn.setAttribute('aria-expanded', 'false')
      }

      const emitDomMutation = (): void => {
        editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
      }

      const actions: Array<{ id: string, label: string, run: () => void }> = [
        {
          id: 'moveUp',
          label: 'Move up',
          run: () => {
            if (activeBlock?.previousElementSibling) {
              activeBlock.previousElementSibling.before(activeBlock)
              emitDomMutation()
            }
          },
        },
        {
          id: 'moveDown',
          label: 'Move down',
          run: () => {
            if (activeBlock?.nextElementSibling) {
              activeBlock.nextElementSibling.after(activeBlock)
              emitDomMutation()
            }
          },
        },
        {
          id: 'duplicate',
          label: 'Duplicate',
          run: () => {
            if (activeBlock) {
              const clone = activeBlock.cloneNode(true) as HTMLElement
              clone.removeAttribute('id')
              activeBlock.after(clone)
              emitDomMutation()
            }
          },
        },
        {
          id: 'delete',
          label: 'Delete',
          run: () => {
            if (activeBlock) {
              activeBlock.remove()
              if (editor.surface.children.length === 0) {
                const p = doc.createElement('p')
                p.appendChild(doc.createElement('br'))
                editor.surface.appendChild(p)
              }
              activeBlock = null
              wrap.hidden = true
              emitDomMutation()
            }
          },
        },
      ]

      for (const act of actions) {
        const item = doc.createElement('button')
        item.type = 'button'
        item.className = 'wysiwyg-drag-menu-item'
        item.setAttribute('role', 'menuitem')
        item.setAttribute('data-block-action', act.id)
        item.textContent = act.label
        item.addEventListener('mousedown', e => e.preventDefault())
        item.addEventListener('click', () => {
          act.run()
          closeMenu()
        })
        menu.appendChild(item)
      }

      btn.addEventListener('mousedown', (e) => {
        // Keep focus in editor without interfering with dragstart
        if (e.button === 0) editor.surface.focus()
      })
      btn.addEventListener('click', () => {
        menuOpen = !menuOpen
        menu.hidden = !menuOpen
        btn.setAttribute('aria-expanded', String(menuOpen))
      })

      btn.addEventListener('dragstart', (e) => {
        if (!activeBlock) return
        draggedBlock = activeBlock
        activeBlock.classList.add('is-dragging')
        e.dataTransfer?.setData('text/plain', activeBlock.textContent || '')
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        closeMenu()
      })

      btn.addEventListener('dragend', () => {
        draggedBlock?.classList.remove('is-dragging')
        draggedBlock = null
        editor.surface.querySelectorAll('.is-drop-before, .is-drop-after').forEach((el) => {
          el.classList.remove('is-drop-before', 'is-drop-after')
        })
      })

      const positionForBlock = (block: HTMLElement): void => {
        activeBlock = block
        const rootRect = editor.root.getBoundingClientRect()
        const blockRect = block.getBoundingClientRect()
        wrap.style.top = `${Math.max(0, Math.round(blockRect.top - rootRect.top))}px`
        wrap.hidden = false
      }

      const onMouseMove = (e: MouseEvent): void => {
        if (menuOpen) return
        const block = findTopLevelBlock(e.target as Node | null, editor.surface)
        if (block) positionForBlock(block)
      }

      const onDragOver = (e: DragEvent): void => {
        if (!draggedBlock) return
        e.preventDefault()
        const target = findTopLevelBlock(e.target as Node | null, editor.surface)
        editor.surface.querySelectorAll('.is-drop-before, .is-drop-after').forEach((el) => {
          el.classList.remove('is-drop-before', 'is-drop-after')
        })
        if (!target || target === draggedBlock) return
        const rect = target.getBoundingClientRect()
        const before = e.clientY < rect.top + rect.height / 2
        target.classList.add(before ? 'is-drop-before' : 'is-drop-after')
      }

      const onDrop = (e: DragEvent): void => {
        if (!draggedBlock) return
        e.preventDefault()
        const target = findTopLevelBlock(e.target as Node | null, editor.surface)
        if (target && target !== draggedBlock) {
          const rect = target.getBoundingClientRect()
          const before = e.clientY < rect.top + rect.height / 2
          if (before) target.before(draggedBlock)
          else target.after(draggedBlock)
          positionForBlock(draggedBlock)
          emitDomMutation()
        }
        draggedBlock.classList.remove('is-dragging')
        draggedBlock = null
        editor.surface.querySelectorAll('.is-drop-before, .is-drop-after').forEach((el) => {
          el.classList.remove('is-drop-before', 'is-drop-after')
        })
      }

      const onDocClick = (e: MouseEvent): void => {
        if (menuOpen && !wrap.contains(e.target as Node)) closeMenu()
      }

      wrap.append(btn, menu)
      editor.root.appendChild(wrap)

      editor.surface.addEventListener('mousemove', onMouseMove)
      editor.surface.addEventListener('dragover', onDragOver)
      editor.surface.addEventListener('drop', onDrop)
      doc.addEventListener('click', onDocClick)

      const host = editor.root as HTMLElement & { __wysiwygDragCleanup?: () => void }
      host.__wysiwygDragCleanup = () => {
        editor.surface.removeEventListener('mousemove', onMouseMove)
        editor.surface.removeEventListener('dragover', onDragOver)
        editor.surface.removeEventListener('drop', onDrop)
        doc.removeEventListener('click', onDocClick)
        wrap.remove()
      }
    },
    onDestroy(editor: WysiwygEditorInstance) {
      const host = editor.root as HTMLElement & { __wysiwygDragCleanup?: () => void }
      host.__wysiwygDragCleanup?.()
      delete host.__wysiwygDragCleanup
    },
  }
}
