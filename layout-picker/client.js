/**
 * Browser half of the layout picker.
 *
 * It polls the Host half for a waiting request and, when one exists, renders a
 * modal over the whole frame. The human ticks layouts, optionally leaves a
 * comment, and confirms; the Host half settles the blocked `pick_layout` call
 * with that answer, so the agent continues in the same turn.
 */
window.__ModuleLoader__.load({
  id: 'dsh-layout-picker',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const POLL_MS = 800

    const CSS = `
      .lp-scrim {
        position: fixed; inset: 0; z-index: 80;
        display: flex; align-items: center; justify-content: center;
        padding: 28px;
        background: rgba(6, 8, 10, 0.55);
        -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
      }
      .lp-panel {
        display: flex; flex-direction: column;
        width: min(1180px, 100%); max-height: calc(100vh - 56px);
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary);
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 14px;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.38);
        font: inherit; overflow: hidden;
      }
      .lp-head { padding: 22px 26px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .lp-title { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: 0.01em; }
      .lp-note { margin: 6px 0 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
      .lp-body {
        padding: 20px 26px; overflow: auto;
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px;
      }
      @media (max-width: 980px) { .lp-body { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 620px) { .lp-body { grid-template-columns: minmax(0, 1fr); } }
      .lp-card {
        position: relative; display: flex; flex-direction: column; gap: 8px;
        padding: 10px; margin: 0; text-align: left; cursor: pointer;
        background: var(--dsw-alias-bg-layer-2);
        color: inherit; font: inherit;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px;
        transition: border-color 120ms ease, transform 120ms ease;
      }
      .lp-card:hover { border-color: var(--dsw-alias-border-l2); }
      .lp-card:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .lp-card[aria-pressed="true"] {
        border-color: var(--dsw-alias-brand-primary);
        box-shadow: 0 0 0 1px var(--dsw-alias-brand-primary) inset;
      }
      .lp-thumb {
        position: relative; display: block; width: 100%; aspect-ratio: 1 / 1;
        overflow: hidden; border-radius: 6px;
        background: var(--dsw-alias-bg-base);
      }
      .lp-thumb img { width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block; }
      .lp-mark {
        position: absolute; top: 6px; right: 6px; width: 20px; height: 20px;
        display: flex; align-items: center; justify-content: center;
        border-radius: 50%; font-size: 12px; font-weight: 700; line-height: 1;
        color: var(--dsw-alias-bg-layer-1);
        background: var(--dsw-alias-brand-primary);
        opacity: 0; transform: scale(0.8); transition: opacity 120ms ease, transform 120ms ease;
      }
      .lp-card[aria-pressed="true"] .lp-mark { opacity: 1; transform: scale(1); }
      .lp-name { font-size: 13.5px; font-weight: 600; }
      .lp-sum { font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
      .lp-tag {
        margin-top: 2px; font-size: 11px; letter-spacing: 0.04em;
        color: var(--dsw-alias-label-secondary); opacity: 0.85;
      }
      .lp-foot {
        display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
        padding: 14px 26px 18px; border-top: 1px solid var(--dsw-alias-border-l1);
      }
      .lp-count { font-size: 12.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      .lp-comment {
        flex: 1 1 260px; min-width: 180px; resize: none;
        padding: 8px 10px; font: inherit; font-size: 12.5px; line-height: 1.5;
        color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-base);
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
      }
      .lp-comment::placeholder { color: var(--dsw-alias-label-secondary); opacity: 0.8; }
      .lp-actions { display: flex; gap: 8px; margin-left: auto; }
      .lp-btn {
        padding: 8px 16px; font: inherit; font-size: 13px; cursor: pointer;
        border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2);
        background: transparent; color: var(--dsw-alias-label-primary);
      }
      .lp-btn:hover { background: var(--dsw-alias-bg-layer-2); }
      .lp-btn[data-kind="primary"] {
        border-color: transparent; font-weight: 600;
        background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1);
      }
      .lp-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .lp-error { flex-basis: 100%; margin: 0; font-size: 12px; color: var(--dsw-alias-state-error-primary); }
    `

    function Picker() {
      const [request, setRequest] = React.useState({ active: false, title: '', note: '', options: [] })
      const [selected, setSelected] = React.useState([])
      const [comment, setComment] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const requestKey = React.useRef('')

      React.useEffect(() => {
        let stopped = false
        const poll = async () => {
          try {
            const response = await fetch('/layout-picker/state', { cache: 'no-store' })
            if (!response.ok) return
            const next = await response.json()
            if (stopped) return
            setRequest((previous) => {
              const sameIdle = previous.active === false && next.active === false
              const sameActive = previous.active === true && next.active === true
                && previous.title === next.title
                && (previous.options || []).length === (next.options || []).length
              return sameIdle || sameActive ? previous : next
            })
          } catch {
            // The Host half may be reloading; the next poll recovers.
          }
        }
        poll()
        const timer = setInterval(poll, POLL_MS)
        return () => { stopped = true; clearInterval(timer) }
      }, [])

      React.useEffect(() => {
        if (request.active === false) return
        const key = request.title + ':' + (request.options || []).map((option) => option.id).join(',')
        if (requestKey.current === key) return
        requestKey.current = key
        setSelected([])
        setComment('')
        setError('')
        setBusy(false)
      }, [request])

      const options = request.options || []
      const active = request.active === true

      const submit = React.useCallback(async (path, body) => {
        setBusy(true)
        setError('')
        try {
          const response = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (!response.ok && response.status !== 409) {
            setError('提交失败，请重试（' + response.status + '）')
            setBusy(false)
            return
          }
          setRequest({ active: false, title: '', note: '', options: [] })
          requestKey.current = ''
          setBusy(false)
        } catch {
          setError('网络异常，请重试')
          setBusy(false)
        }
      }, [])

      const dismiss = React.useCallback((reason) => {
        if (busy) return
        void submit('/layout-picker/cancel', { reason: typeof reason === 'string' ? reason : 'unknown' })
      }, [busy, submit])

      React.useEffect(() => {
        if (!active) return
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            dismiss('escape')
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [active, dismiss])

      if (!active) return null

      const toggle = (id) => {
        setSelected((previous) => previous.includes(id)
          ? previous.filter((item) => item !== id)
          : previous.concat([id]))
      }

      return h('div', { className: 'lp-scrim' }, [
        h('style', { key: 'style', dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', {
          key: 'panel',
          className: 'lp-panel',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': request.title || '选择版式',
        }, [
          h('div', { key: 'head', className: 'lp-head' }, [
            h('h2', { key: 'title', className: 'lp-title' }, request.title || '选择版式'),
            request.note
              ? h('p', { key: 'note', className: 'lp-note' }, request.note)
              : null,
          ]),
          h('div', { key: 'body', className: 'lp-body' }, options.map((option) => {
            const on = selected.includes(option.id)
            return h('button', {
              key: option.id,
              type: 'button',
              className: 'lp-card',
              'aria-pressed': on ? 'true' : 'false',
              onClick: () => toggle(option.id),
            }, [
              h('span', { key: 'thumb', className: 'lp-thumb' }, [
                h('img', { key: 'img', src: option.preview, alt: '', loading: 'eager' }),
                h('span', { key: 'mark', className: 'lp-mark', 'aria-hidden': 'true' }, '✓'),
              ]),
              h('span', { key: 'name', className: 'lp-name' }, option.name),
              h('span', { key: 'sum', className: 'lp-sum' }, option.summary),
              option.note ? h('span', { key: 'tag', className: 'lp-tag' }, option.note) : null,
            ])
          })),
          h('div', { key: 'foot', className: 'lp-foot' }, [
            h('span', { key: 'count', className: 'lp-count' },
              selected.length === 0 ? '未选择' : '已选 ' + selected.length + ' 项'),
            h('textarea', {
              key: 'comment',
              className: 'lp-comment',
              rows: 1,
              placeholder: '补充一句（可选），例如「只要 D4，配色沿用现在的」',
              value: comment,
              onChange: (event) => setComment(event.target.value),
            }),
            h('div', { key: 'actions', className: 'lp-actions' }, [
              h('button', {
                key: 'cancel', type: 'button', className: 'lp-btn',
                disabled: busy, onClick: () => dismiss('button'),
              }, '先不选'),
              h('button', {
                key: 'ok', type: 'button', className: 'lp-btn', 'data-kind': 'primary',
                disabled: busy || selected.length === 0,
                onClick: () => void submit('/layout-picker/choose', { choices: selected, comment }),
              }, busy ? '提交中…' : '确认选择'),
            ]),
            error ? h('p', { key: 'error', className: 'lp-error', role: 'alert' }, error) : null,
          ]),
        ]),
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'layout-picker',
          order: 10,
          label: 'Layout picker',
        }, Picker))
      },
    }
  },
})
