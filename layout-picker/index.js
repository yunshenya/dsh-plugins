/**
 * Host half of the layout picker.
 *
 * It owns three things:
 *   1. a `pick_layout` tool the agent calls, which blocks until the user either
 *      confirms a choice in the browser or dismisses the picker;
 *   2. the HTTP routes the browser half polls (`/layout-picker/state`) and posts
 *      to (`/layout-picker/choose`, `/layout-picker/cancel`);
 *   3. the preview images served from this package.
 *
 * The pending request is process-wide and single-instance: one picker at a time
 * keeps the confirmation unambiguous for the one human using this profile.
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))
const ROUTE_PREFIX = '/layout-picker'

/** The five homepage directions this picker offers. */
const LAYOUTS = [
  {
    id: 'd1',
    name: '纸上 · 杂志编辑',
    summary: '衬线大标题 + 出血大图 + 编号索引，像一本被编辑过的杂志。',
    note: '气质：文化、克制',
  },
  {
    id: 'd2',
    name: '栅格 · 瑞士极简',
    summary: '108px 宣言标题 + 精确对齐的索引表 + 数据窄栏，黑白加一点红。',
    note: '气质：锋利、理性',
  },
  {
    id: 'd3',
    name: '山水 · 东方留白',
    summary: '宣纸、宋体、竖排题跋与印章，窄栏居中，靠留白撑气质。',
    note: '气质：安静、书卷',
  },
  {
    id: 'd4',
    name: '仪器 · 精工暗色',
    summary: '保留暗色科技感，去掉圆角与光晕，换成发丝线与等宽读数。',
    note: '气质：精密、工程师',
  },
  {
    id: 'd5',
    name: '画报 · 二次元杂志',
    summary: '通栏角色插画 + 叠压标题 + 不等高推荐栏，保留二次元身份。',
    note: '气质：杂志、图片驱动',
  },
]

/** Shape returned by `pick_layout`; also the tool's declared output schema. */
const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['chosen', 'dismissed', 'timeout', 'busy', 'cancelled'] },
    choices: { type: 'array', items: { type: 'string' } },
    comment: { type: 'string' },
    reason: { type: 'string' },
    elapsedMs: { type: 'number' },
  },
  required: ['status', 'choices'],
  additionalProperties: false,
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

/** @type {{ title: string, note: string, options: unknown[], resolve: (value: any) => void, settled: boolean } | null} */
let pending = null

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { ...JSON_HEADERS, 'content-length': Buffer.byteLength(payload) })
  res.end(payload)
}

function settle(status, choices = [], comment = '', reason = '') {
  const current = pending
  if (current === null) return false
  pending = null
  if (current.settled) return false
  current.settled = true
  clearTimeout(current.timer)
  current.resolve({ status, choices, comment, reason, elapsedMs: Date.now() - current.startedAt })
  return true
}

async function readJsonBody(req, limitBytes = 64 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limitBytes) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (total === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Answer the browser half's poll: is a picker waiting, and for what. */
function answerState(res) {
  if (pending === null) {
    sendJson(res, 200, { active: false, title: '', note: '', options: [] })
    return
  }
  sendJson(res, 200, {
    active: true,
    title: pending.title,
    note: pending.note,
    options: pending.options.map((option) => ({
      ...option,
      preview: `${ROUTE_PREFIX}/preview/${option.id}.jpg`,
    })),
  })
}

/** Run one `pick_layout` call: announce the picker, then wait for the human. */
function waitForChoice({ title, note, options, waitMs }, signal) {
  if (pending !== null) {
    return Promise.resolve({ status: 'busy', choices: [] })
  }
  return new Promise((resolve) => {
    const finish = (value) => {
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = () => {
      if (pending !== null && pending.settled === false) {
        clearTimeout(pending.timer)
        pending = null
      }
      finish({ status: 'cancelled', choices: [] })
    }
    const timer = setTimeout(() => {
      if (pending !== null) {
        pending.settled = true
        pending = null
      }
      finish({ status: 'timeout', choices: [] })
    }, waitMs)

    pending = {
      title,
      note,
      options,
      startedAt: Date.now(),
      settled: false,
      timer,
      resolve: (value) => {
        // `settle()` already cleared the module-level slot and the timer.
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
    }
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export const inject = ['tools', 'webServer']

export const name = 'layout-picker'

export function apply(ctx, config = {}) {
  const defaultWaitMs = Number(config.waitMs ?? 20 * 60 * 1000)

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    async handler(req, res) {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname

      if (pathname === `${ROUTE_PREFIX}/state`) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { error: 'method not allowed' })
          return
        }
        answerState(res)
        return
      }

      if (pathname === `${ROUTE_PREFIX}/choose`) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' })
          return
        }
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          sendJson(res, 400, { error: 'bad request body' })
          return
        }
        const known = new Set(LAYOUTS.map((layout) => layout.id))
        const choices = Array.isArray(body.choices)
          ? body.choices.filter((id) => typeof id === 'string' && known.has(id))
          : []
        if (choices.length === 0) {
          sendJson(res, 400, { error: 'no known layout id was chosen' })
          return
        }
        const comment = typeof body.comment === 'string' ? body.comment.slice(0, 2000) : ''
        const accepted = settle('chosen', choices, comment)
        sendJson(res, accepted ? 200 : 409, { accepted })
        return
      }

      if (pathname === `${ROUTE_PREFIX}/cancel`) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' })
          return
        }
        let reason = ''
        try {
          const body = await readJsonBody(req)
          reason = typeof body.reason === 'string' ? body.reason.slice(0, 40) : ''
        } catch {
          reason = 'unreadable'
        }
        const accepted = settle('dismissed', [], '', reason)
        sendJson(res, accepted ? 200 : 409, { accepted })
        return
      }

      if (pathname.startsWith(`${ROUTE_PREFIX}/preview/`)) {
        const file = pathname.slice(`${ROUTE_PREFIX}/preview/`.length)
        if (!/^[a-z0-9-]{1,32}\.jpg$/.test(file)) {
          sendJson(res, 404, { error: 'not found' })
          return
        }
        try {
          const bytes = await readFile(join(PACKAGE_DIR, 'previews', file))
          res.writeHead(200, {
            'content-type': 'image/jpeg',
            'content-length': bytes.length,
            'cache-control': 'public, max-age=300',
          })
          res.end(bytes)
        } catch {
          sendJson(res, 404, { error: 'not found' })
        }
        return
      }

      sendJson(res, 404, { error: 'not found' })
    },
  }), 'layout-picker.routes()')

  ctx.effect(() => ctx.tools.register({
    name: 'pick_layout',
    description:
      'Open an in-app picker that shows visual options (a title, a preview image and a summary for each) '
      + 'and wait for the human to tick one or more of them. Use it whenever the human must choose between '
      + 'design directions, layouts, or other visual alternatives instead of describing them in text. '
      + 'Returns the chosen option ids, an optional free-text comment, and whether the human confirmed or dismissed.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Heading shown at the top of the picker.' },
        note: { type: 'string', description: 'One short line of guidance shown under the heading.' },
        waitMs: {
          type: 'number',
          description: 'How long to keep waiting for the human, in milliseconds. Omit for the plugin default.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
      },
    },
    async execute(args, exec) {
      const input = args !== null && typeof args === 'object' ? args : {}
      const title = typeof input.title === 'string' && input.title.trim() !== ''
        ? input.title.trim()
        : '选择一套版式'
      const note = typeof input.note === 'string' ? input.note.trim() : ''
      const requested = Number(input.waitMs)
      const waitMs = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 60 * 60 * 1000) : defaultWaitMs
      return waitForChoice({
        title,
        note,
        options: LAYOUTS.map((layout) => ({
          id: layout.id,
          name: layout.name,
          summary: layout.summary,
          note: layout.note,
        })),
        waitMs,
      }, exec.signal)
    },
  }), 'layout-picker.tool()')
}
