// Both Vue apps render request failures in alert regions. Keep the message and
// any retry action owned by the page, and present new failures at the point of use.
const errorRegion = '[role="alert"], .error, .form-error, .error-message, .error-state, .password-error'
const modalRegion = 'dialog[open], [aria-modal="true"], .modal-overlay > div, .modal-mask > div, .modal-mask > form, .external-dialog'

export function showActionError(message) {
  document.dispatchEvent(new CustomEvent('ui-action-error', {detail: message}))
}

export function installErrorFeedback(router) {
  let shown = new Map()
  const invalidFields = new Set()
  const box = document.createElement('dialog')
  box.className = 'ui-error-feedback'
  box.setAttribute('role', 'alertdialog')
  box.setAttribute('aria-labelledby', 'ui-error-heading')
  box.setAttribute('aria-describedby', 'ui-error-messages')
  const heading = document.createElement('h2')
  heading.id = 'ui-error-heading'
  heading.textContent = '操作提示'
  const messages = document.createElement('ul')
  messages.id = 'ui-error-messages'
  const actions = document.createElement('div')
  actions.className = 'ui-error-actions'
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = '知道了'
  box.append(heading, messages, actions, close)
  document.body.append(box)
  let returnFocus = null

  function dismiss() {
    if (box.open) box.close()
    if (returnFocus?.isConnected) returnFocus.focus()
    returnFocus = null
    actions.replaceChildren()
  }
  close.addEventListener('click', dismiss)
  box.addEventListener('cancel', event => { event.preventDefault(); dismiss() })

  function present(lines, target, retryButtons = []) {
    const visibleModal = [...document.querySelectorAll('.ui-app :is(' + modalRegion + ')')]
      .filter(element => element.getClientRects().length).at(-1)
    if (visibleModal) {
      let notice = visibleModal.querySelector('[data-dialog-error]')
      if (!notice) {
        notice = document.createElement('p')
        notice.dataset.dialogError = ''
        notice.setAttribute('role','alert')
        visibleModal.prepend(notice)
      }
      notice.textContent = [...new Set(lines)].join('\n')
      revealInDialog(notice)
      return
    }
    if (!box.open || target) returnFocus = target || document.activeElement
    const previous = box.open ? Array.from(messages.children, li => li.textContent) : []
    messages.replaceChildren(...[...new Set([...previous, ...lines])].map(text => {
      const item = document.createElement('li')
      item.textContent = text
      return item
    }))
    for (const source of retryButtons) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = source.textContent.trim()
      button.addEventListener('click', () => { dismiss(); if (source.isConnected) source.click() })
      actions.append(button)
    }
    if (!box.open) box.showModal()
    close.focus()
  }

  function revealInDialog(element) {
    element.tabIndex = -1
    element.focus()
    element.scrollIntoView({block:'nearest'})
  }
  document.addEventListener('ui-action-error', event => present([event.detail]))

  // HTML constraint validation fires once per invalid field in a submission.
  // Collect the entire group and restore focus to its first field on dismissal.
  document.addEventListener('invalid', event => {
    const field = event.target
    if (!field.closest('.ui-app')) return
    event.preventDefault()
    invalidFields.add(field)
    if (invalidFields.size !== 1) return
    setTimeout(() => {
      const fields = [...invalidFields].filter(input => input.isConnected)
      invalidFields.clear()
      if (!fields.length) return
      if (fields[0].closest(modalRegion)) { fields[0].focus(); return }
      const lines = fields.map(input => {
        const label = input.getAttribute('aria-label') || input.labels?.[0]?.firstChild?.textContent?.trim()
        return [label, input.validationMessage].filter(Boolean).join('：')
      })
      present(lines, fields[0])
    })
  }, true)

  function inspect() {
    const lines = []
    const retries = []
    const visible = new Map()
    let localError = null
    for (const region of document.querySelectorAll('.ui-app :is(' + errorRegion + ')')) {
      if (!region.getClientRects().length || region.parentElement?.closest(errorRegion)) continue
      let text = region.innerText.trim()
      const buttons = [...region.querySelectorAll('button:not(:disabled)')]
      if (buttons.length) {
        const copy = region.cloneNode(true)
        copy.querySelectorAll('button').forEach(el => el.remove())
        text = copy.textContent.trim()
      }
      visible.set(region,text)
      if (!text || shown.get(region) === text) continue
      if (region.hasAttribute('data-dialog-error')) continue
      if (region.closest(modalRegion)) localError ||= region
      else {
        // Pages keep their original retry controls and detailed import results.
        if (!region.querySelector('button,a,input,select,textarea,ul,ol') && !region.matches('ul,ol')) {
          region.dataset.popupMessage = ''
        }
        lines.push(text)
        retries.push(...buttons)
      }
    }
    shown = visible
    if (localError) revealInDialog(localError)
    else if (lines.length) present(lines, null, retries)
  }
  const observer = new MutationObserver(records => {
    if (records.some(record => !box.contains(record.target))) inspect()
  })
  observer.observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['class','hidden','role','style']})
  router.afterEach((to, from, failure) => { if (box.open && !failure && to.fullPath !== from.fullPath) dismiss() })
}
