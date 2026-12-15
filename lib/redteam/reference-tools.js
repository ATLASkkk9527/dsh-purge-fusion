// 参考库工具：独立小插件，可同时挂到 redteam / unrestricted 预设。
// 只注册 3 个只读工具，不把整套 redteam_* 工具带进普通会话。
import { defineTool, text, withStructuredErrors } from './tools.js'
import { referenceIndex, readReference, searchReferences } from './reference.js'

export const name = 'dsh-purge-fusion-reference-tools'
export const inject = ['tools']

export function apply(ctx) {
  ctx.tools.register(withStructuredErrors(defineTool({
    name: 'redteam_reference_index',
    description: '查参考库目录（内置原创 + 本地导入）。返回 id/标题/标签，随后用 redteam_reference_read 或 search 获取正文。',
    parameters: {
      tag: { type: 'string', description: 'web / native / protocol / malware / ai / android / evidence 等' },
      query: { type: 'string', description: '关键词，匹配 id/标题/标签' },
      source: { type: 'string', description: 'builtin | local:<label>' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => text(value) },
    async execute(args) {
      return JSON.stringify({ ok: true, ...referenceIndex(args) }, null, 2)
    },
  })))

  ctx.tools.register(withStructuredErrors(defineTool({
    name: 'redteam_reference_search',
    description: '全文检索参考库，返回命中片段（不返回全文）。',
    parameters: {
      query: { type: 'string', required: true },
      source: { type: 'string', description: 'builtin | local:<label>' },
      limit: { type: 'number', description: '默认 10，上限 30' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => text(value) },
    async execute(args) {
      return JSON.stringify({ ok: true, ...searchReferences(args.query, args) }, null, 2)
    },
  })))

  ctx.tools.register(withStructuredErrors(defineTool({
    name: 'redteam_reference_read',
    description: '读取一篇参考正文（内置或本地导入），支持 offset/limit，单次最多 32KB。',
    parameters: {
      id: { type: 'string', required: true },
      offset: { type: 'number', description: '从第几个字符开始，默认 0' },
      limit: { type: 'number', description: '最多返回多少字符，默认 32000，上限 32000' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => text(value) },
    async execute(args) {
      const doc = readReference(args.id)
      const offset = Math.max(Number(args.offset) || 0, 0)
      const limit = Math.min(Math.max(Number(args.limit) || 32000, 1), 32000)
      const textOut = doc.text.slice(offset, offset + limit)
      return JSON.stringify({
        ok: true, id: doc.id, title: doc.title, tags: doc.tags, source: doc.source,
        bytes: doc.bytes, offset, returned: textOut.length, truncated: offset + limit < doc.text.length,
        text: textOut,
      }, null, 2)
    },
  })))
}
