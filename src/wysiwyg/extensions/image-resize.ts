import type { WysiwygEditorInstance, WysiwygExtension } from '../types'

const WIDTH_PRESETS = ['25%', '50%', '75%', '100%'] as const

/**
 * Click any `<img>` inside the editor to show a floating resize & alt-text
 * toolbar (`25%`, `50%`, `75%`, `100%`, Alt text editor, Remove).
 */
export function createImageResizeExtension(): WysiwygExtension {
  return {
    name: 'imageResize',
    onInit(editor: WysiwygEditorInstance) {
      const doc = editor.root.ownerDocument
      const bar = doc.createElement('div')
      bar.className = 'wysiwyg-image-bar'
      bar.setAttribute('role', 'toolbar')
      bar.setAttribute('aria-label', 'Image controls')
      bar.hidden = true

      let selectedImg: HTMLImageElement | null = null

      const emitMutation = (): void => {
        editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
      }

      const hide = (): void => {
        selectedImg?.classList.remove('is-selected')
        selectedImg = null
        bar.hidden = true
      }

      const sizeBtns: HTMLButtonElement[] = []
      for (const preset of WIDTH_PRESETS) {
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = 'wysiwyg-image-bar-btn'
        btn.setAttribute('data-image-width', preset)
        btn.textContent = preset
        btn.addEventListener('mousedown', e => e.preventDefault())
        btn.addEventListener('click', () => {
          if (!selectedImg) return
          selectedImg.setAttribute('data-width', preset)
          selectedImg.style.width = preset
          syncActiveWidth()
          emitMutation()
        })
        sizeBtns.push(btn)
        bar.appendChild(btn)
      }

      const altInput = doc.createElement('input')
      altInput.type = 'text'
      altInput.className = 'wysiwyg-image-bar-alt'
      altInput.placeholder = 'Alt text'
      altInput.setAttribute('aria-label', 'Image alt text')
      altInput.addEventListener('input', () => {
        if (!selectedImg) return
        selectedImg.setAttribute('alt', altInput.value)
        emitMutation()
      })

      const removeBtn = doc.createElement('button')
      removeBtn.type = 'button'
      removeBtn.className = 'wysiwyg-image-bar-btn wysiwyg-image-bar-btn--danger'
      removeBtn.setAttribute('data-image-action', 'remove')
      removeBtn.setAttribute('aria-label', 'Remove image')
      removeBtn.textContent = 'Delete'
      removeBtn.addEventListener('mousedown', e => e.preventDefault())
      removeBtn.addEventListener('click', () => {
        if (!selectedImg) return
        const figure = selectedImg.closest('figure.wysiwyg-image')
        if (figure && editor.surface.contains(figure)) figure.remove()
        else selectedImg.remove()
        hide()
        emitMutation()
      })

      bar.append(altInput, removeBtn)
      editor.root.appendChild(bar)

      const syncActiveWidth = (): void => {
        const cur = selectedImg?.getAttribute('data-width') || selectedImg?.style.width || '100%'
        for (const b of sizeBtns) {
          const active = b.getAttribute('data-image-width') === cur
          b.classList.toggle('is-active', active)
          b.setAttribute('aria-pressed', String(active))
        }
      }

      const onSurfaceClick = (e: MouseEvent): void => {
        const target = e.target as HTMLElement | null
        if (target && target.tagName === 'IMG' && editor.surface.contains(target)) {
          selectedImg?.classList.remove('is-selected')
          selectedImg = target as HTMLImageElement
          selectedImg.classList.add('is-selected')
          altInput.value = selectedImg.getAttribute('alt') || ''
          syncActiveWidth()
          const rootRect = editor.root.getBoundingClientRect()
          const imgRect = selectedImg.getBoundingClientRect()
          bar.hidden = false
          bar.style.top = `${Math.max(0, Math.round(imgRect.top - rootRect.top - 40))}px`
          bar.style.left = `${Math.max(0, Math.round(imgRect.left - rootRect.left))}px`
        }
        else if (!bar.contains(target)) {
          hide()
        }
      }

      const onDocKeyDown = (e: KeyboardEvent): void => {
        if (e.key === 'Escape' && selectedImg) hide()
      }

      editor.surface.addEventListener('click', onSurfaceClick)
      doc.addEventListener('keydown', onDocKeyDown)

      const host = editor.root as HTMLElement & { __wysiwygImgResizeCleanup?: () => void }
      host.__wysiwygImgResizeCleanup = () => {
        editor.surface.removeEventListener('click', onSurfaceClick)
        doc.removeEventListener('keydown', onDocKeyDown)
        bar.remove()
      }
    },
    onDestroy(editor: WysiwygEditorInstance) {
      const host = editor.root as HTMLElement & { __wysiwygImgResizeCleanup?: () => void }
      host.__wysiwygImgResizeCleanup?.()
      delete host.__wysiwygImgResizeCleanup
    },
  }
}
