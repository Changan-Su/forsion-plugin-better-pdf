/**
 * 自检:`node check.mjs`(不起应用)。四组:
 *  1. 构建产物过得了宿主的装载闸,且和 src 是同步的(市场装 zip 不构建,忘了重打就是发旧代码)。
 *  2. 插件的形状:不声明 fileExtensions(.pdf 是「接管」内置类型,不是自有类型)、装好是空的、样式不外溢。
 *  3. 文案:每条都有中英两种,英文里不夹汉字,占位符两边一致。
 *  4. 批注存取的几条保命路径(读不出来的旧文件绝不覆盖、新版本写的文件只读、改名后认回来、没批注不留空文件、
 *     两个窗口不互相盖、没存上的留着重试、刚关又开不丢、窗口要关时同步写、一次删几条再撤销、
 *     插件数据里的位置记录读不出来时不写也不认领)
 *     和选区 / 白板元素的几何 —— 用内存里的假宿主跑。
 * 界面交互要真应用:见 verify/smoke.cjs。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { strict as A } from 'node:assert'
import { build } from 'esbuild'
import { options } from './build.mjs'

const fail = []
const t = async (name, fn) => {
  try { await fn(); console.log(`PASS  ${name}`) } catch (e) { fail.push(name); console.log(`FAIL  ${name}\n      ${String(e.message).split('\n')[0]}`) }
}
const read = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
/** 把一个源文件打成 ESM 再 import 进来(它里面的 `ctx` 是全局自由变量,由下面的假宿主提供)。 */
const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent' })
  return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}#${Math.random()}`)
}

const main = read('main.js')
const manifest = JSON.parse(read('manifest.json'))
const pkg = JSON.parse(read('package.json'))
const css = read('src/style.css')
const readerSource = read('src/reader.ts')

// ── 1. 构建产物 ──
await t('main.js 是裸 setup 体(顶层无 import/export),能被 new Function 构造', () => {
  A.ok(!/^\s*(import|export)\s/m.test(main))
  new Function('ctx', main)
})
await t('main.js 和 src 同步(改了源码要重跑 node build.mjs)', async () => {
  const r = await build({ ...options, write: false, logLevel: 'silent' })
  A.ok(r.outputFiles[0].text === main, 'src 改过了但 main.js 没重打')
})
for (const [what, needle] of [['接管 .pdf', 'override:!0'], ['右栏视图', 'registerView'], ['白板层探测', 'mountBoard'], ['旁挂文件', '.annot.json'], ['pdf.js 样式作用域', '@scope (.pr-root)']]) {
  await t(`产物里有:${what}`, () => A.ok(main.includes(needle), `找不到 ${needle}`))
}
await t('PDF 加载状态可被辅助技术理解:busy/live/错误提示与重试名称', () => {
  for (const needle of ['aria-busy', 'aria-live', 'aria-atomic', 'role', 'aria-label="${esc(t(\'state.retry\'))}"']) A.ok(readerSource.includes(needle), `缺少 ${needle}`)
})

// ── 2. 形状 ──
await t('manifest 不声明 fileExtensions(.pdf 是接管,不是自有类型)', () => A.equal(manifest.fileExtensions, undefined))
await t('manifest / package.json 版本一致,且写了 minAppVersion', () => { A.equal(manifest.version, pkg.version); A.ok(manifest.minAppVersion) })
await t('装好是空的:仓里不带 PDF、不带批注文件', () => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name === '.git' || e.name === '.shots' ? [] : e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
  A.deepEqual(walk('.').filter((f) => /\.pdf$|\.annot\.json/i.test(f)), [])
})
await t('样式不外溢:每条规则都落在 .pr- 下,不写 ::-webkit-scrollbar', () => {
  A.ok(!css.includes('::-webkit-scrollbar'))
  A.ok(!/dashed/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), '界面里不画虚线边框(宿主 DESIGN §6)')
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{}]+\{/g, '').split('}').map((r) => r.split('{')[0].trim()).filter(Boolean)
  // 先把 :is(…) 之类括号里的逗号拿掉,再按逗号拆成单条选择器
  const loose = selectors.flatMap((s) => s.replace(/\([^()]*\)/g, '()').split(',')).map((s) => s.trim()).filter((s) => s && !s.includes('.pr-'))
  A.deepEqual(loose, [])
})

// ── 3. 文案 ──
globalThis.ctx = { getLocale: () => 'zh' }
const { MESSAGES, t: tr } = await load('src/i18n.ts')
await t(`文案 ${Object.keys(MESSAGES).length} 条:中英成对、英文不夹汉字、占位符一致`, () => {
  for (const [k, [zh, en]] of Object.entries(MESSAGES)) {
    A.ok(zh && en, `${k} 缺一种语言`)
    A.ok(!/[一-鿿]/.test(en), `${k} 的英文里有汉字:${en}`)
    A.deepEqual((en.match(/\{\w+\}/g) ?? []).sort(), (zh.match(/\{\w+\}/g) ?? []).sort(), `${k} 的占位符两边不一致`)
  }
  A.equal(tr('card.page', { n: 3 }), '第 3 页')
})
await t('源码里用到的文案键都在表里', () => {
  const used = new Set()
  for (const f of readdirSync('src').filter((f) => f.endsWith('.ts'))) for (const m of read(`src/${f}`).matchAll(/\bt\('([a-z]+\.[\w.-]+)'/g)) used.add(m[1])
  A.deepEqual([...used].filter((k) => !MESSAGES[k]), [])
  for (const k of ['kind.ink', 'kind.highlight', 'kind.area', 'tool.eraser', 'tool.shape', 'pen.thin-thick-thin', 'shape.rectangle', 'shape.line', 'list.noMatch', 'chat.unavailable']) A.ok(MESSAGES[k], k) // 拼出来的键
})

// ── 4. 批注存取 + 选区几何(假宿主:内存里的库) ──
const enc = new TextEncoder(), dec = new TextDecoder()
function fakeHost() {
  const files = new Map(), notes = []
  let data = null
  globalThis.ctx = {
    getLocale: () => 'zh',
    notify: (m) => notes.push(m),
    loadData: async () => data,
    saveData: async (v) => { data = JSON.parse(JSON.stringify(v)) },
    app: {
      readBytes: async (p) => files.get(p) ?? null,
      writeBytes: async (p, b) => { if (host.failWrite?.(p)) throw new Error('写不进去'); files.set(p, b) },
    },
  }
  const host = { files, notes, failWrite: null, seen: () => data?.seen ?? {} }
  return host
}
const saved = (files, p) => JSON.parse(dec.decode(files.get(p)))
const A1 = { type: 'highlight', page: 0, color: '#ffd400', quads: [[1, 2, 3, 2, 1, 0, 3, 0]], text: 'x' }

await t('没批注过的 PDF 不留空文件;加一条之后落盘,内容读得回来', async () => {
  const { files } = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('文献/A.pdf', 'fp-a')
  d.changed(); await d.flush()
  A.equal(files.size, 0)
  d.add(A1); await d.flush()
  const saved = JSON.parse(dec.decode(files.get('文献/.A.pdf.annot.json')))
  A.equal(saved.fingerprint, 'fp-a'); A.equal(saved.annots[0].text, 'x'); A.ok(saved.annots[0].id && saved.annots[0].created)
})
await t('读不出来的旧文件绝不覆盖:原样另存一份,再从空白开始', async () => {
  const { files, notes } = fakeHost()
  files.set('.B.pdf.annot.json', enc.encode('{ 坏掉的 json'))
  const S = await load('src/store.ts')
  const d = await S.acquire('B.pdf', 'fp-b')
  const kept = [...files.keys()].find((k) => k.startsWith('.B.pdf.annot.json.broken-'))
  A.ok(kept, '没有另存'); A.equal(dec.decode(files.get(kept)), '{ 坏掉的 json'); A.equal(notes.length, 1)
  d.add(A1); await d.flush()
  A.equal(JSON.parse(dec.decode(files.get('.B.pdf.annot.json'))).annots.length, 1)
  A.equal(dec.decode(files.get(kept)), '{ 坏掉的 json')
})
await t('更新版本的插件写的文件:只读,改了也不落盘', async () => {
  const { files } = fakeHost()
  const newer = JSON.stringify({ version: 99, fingerprint: 'fp-c', annots: [{ ...A1, id: 'k', created: '', modified: '' }], ink: {}, future: true })
  files.set('.C.pdf.annot.json', enc.encode(newer))
  const S = await load('src/store.ts')
  const d = await S.acquire('C.pdf', 'fp-c')
  A.equal(d.readonly, true); A.equal(d.data.annots.length, 1)
  d.add(A1); await d.flush()
  A.equal(dec.decode(files.get('.C.pdf.annot.json')), newer)
})
await t('别的程序写进批注文件的东西不能进页面的 HTML:id 不像样的条目不收,颜色不像样的换回黄色', async () => {
  const { files } = fakeHost()
  const evil = '#fff"><img src=x onerror="alert(1)">'
  files.set('.X.pdf.annot.json', enc.encode(JSON.stringify({ version: 1, fingerprint: 'fp-x', ink: {}, annots: [
    { ...A1, id: 'ok-1', color: evil, created: '', modified: '' }, { ...A1, id: 'ok_2', color: '#12AB34', created: '', modified: '' },
    { ...A1, id: 'x" onmouseover="alert(1)', created: '', modified: '' }, { ...A1, id: 7, created: '', modified: '' }, null,
  ] })))
  const d = await (await load('src/store.ts')).acquire('X.pdf', 'fp-x')
  A.deepEqual(d.data.annots.map((a) => [a.id, a.color]), [['ok-1', '#ffd400'], ['ok_2', '#12AB34']])
})

await t('PDF 改名 / 挪走之后按指纹把批注认回来,原处那份不动', async () => {
  const { files } = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('旧/D.pdf', 'fp-d'); d.add(A1); await d.flush(); S.release(d); await d.flush()
  const moved = await S.acquire('新/D2.pdf', 'fp-d')
  A.equal(moved.data.annots.length, 1)
  await moved.flush()
  A.ok(files.has('新/.D2.pdf.annot.json'), '新位置没落一份'); A.ok(files.has('旧/.D.pdf.annot.json'))
})
await t('同一份 PDF 开两个标签共用一份批注(各写各的会互相盖掉)', async () => {
  fakeHost()
  const S = await load('src/store.ts')
  const [a, b] = await Promise.all([S.acquire('E.pdf', 'fp-e'), S.acquire('E.pdf', 'fp-e')])
  A.equal(a, b); A.equal(a.refs, 2)
})
await t('两个窗口各开同一份 PDF:各写各的不互相盖,删掉的也不被对方带回来', async () => {
  const { files } = fakeHost()
  const W1 = await load('src/store.ts'), W2 = await load('src/store.ts') // 两个模块实例 = 两个窗口,共用同一个盘
  const a = await W1.acquire('F.pdf', 'fp-f'), b = await W2.acquire('F.pdf', 'fp-f')
  const x = a.add({ ...A1, text: '甲' }); await a.flush()
  b.add({ ...A1, text: '乙' }); b.data.ink = { 0: [{ id: 's1', version: 1, x: 1, y: 2 }] }; b.changed(); await b.flush()
  A.deepEqual(saved(files, '.F.pdf.annot.json').annots.map((n) => n.text).sort(), ['乙', '甲'])
  A.deepEqual(b.data.annots.map((n) => n.text).sort(), ['乙', '甲'], '乙窗口内存里没并进甲写的')
  a.remove(x.id); await a.flush()
  const end = saved(files, '.F.pdf.annot.json')
  A.deepEqual(end.annots.map((n) => n.text), ['乙']); A.equal(end.ink[0][0].id, 's1')
  b.patch(b.data.annots[0].id, { comment: '改' }); await b.flush()
  A.deepEqual(saved(files, '.F.pdf.annot.json').annots.map((n) => n.text), ['乙'], '甲删掉的被乙带回来了')
})
await t('撤销创建再重做会保留另一窗口已写入的备注，尊重已删除的批注', async () => {
  for (const deleted of [false, true]) {
    const { files } = fakeHost()
    const filename = '.Annotation History.pdf.annot.json'
    const W1 = await load('src/store.ts'), W2 = await load('src/store.ts')
    const reader = await W1.acquire('Annotation History.pdf', 'history')
    const mark = reader.add(A1)
    await reader.flush()
    const other = await W2.acquire('Annotation History.pdf', 'history')
    if (deleted) other.remove(mark.id)
    else other.patch(mark.id, { comment: 'Saved in the second window', tags: ['review'] })
    await other.flush()
    let removed
    const undo = reader.withLatestAnnotations(() => { removed = reader.removeMany([mark.id]) })
    const redo = reader.withLatestAnnotations(() => { reader.restore(removed) })
    A.deepEqual(await Promise.all([undo, redo]), [true, true])
    const annots = saved(files, filename).annots
    if (deleted) A.deepEqual(annots, [])
    else {
      A.equal(annots[0]?.id, mark.id)
      A.equal(annots[0]?.comment, 'Saved in the second window')
      A.deepEqual(annots[0]?.tags, ['review'])
    }
  }
})
await t('读取新磁盘状态失败时保留原文件并保留撤销重试机会', async () => {
  const { files } = fakeHost()
  const filename = '.History Failure.pdf.annot.json'
  const S = await load('src/store.ts')
  const reader = await S.acquire('History Failure.pdf', 'history-failure')
  const mark = reader.add(A1)
  await reader.flush()
  const before = files.get(filename)
  const undo = () => reader.withLatestAnnotations(() => { reader.removeMany([mark.id]) })
  const readBytes = ctx.app.readBytes
  ctx.app.readBytes = async () => null
  A.equal(await undo(), false)
  A.equal(reader.data.annots[0]?.id, mark.id)
  A.equal(files.get(filename), before)
  ctx.app.readBytes = readBytes
  files.set(filename, enc.encode('{unreadable'))
  A.equal(await undo(), false)
  A.equal(reader.data.annots[0]?.id, mark.id)
  reader.flushNow()
  A.equal(dec.decode(files.get(filename)), '{unreadable')
  files.set(filename, before)
  A.equal(await undo(), true)
  A.deepEqual(saved(files, filename).annots, [])
})
await t('等待读取历史时关闭，仍立即保存已有的批注编辑', async () => {
  const { files } = fakeHost()
  const filename = '.History Shutdown.pdf.annot.json'
  const S = await load('src/store.ts')
  const reader = await S.acquire('History Shutdown.pdf', 'history-shutdown')
  const mark = reader.add(A1), other = reader.add({ ...A1, text: 'Other annotation' })
  await reader.flush()
  const readBytes = ctx.app.readBytes
  const gate = Promise.withResolvers(), reading = Promise.withResolvers()
  ctx.app.readBytes = async (...args) => {
    reading.resolve()
    await gate.promise
    return readBytes(...args)
  }
  reader.patch(other.id, { comment: 'Keep this on close' })
  const undo = reader.withLatestAnnotations(() => { reader.removeMany([mark.id]) })
  await reading.promise
  reader.flushNow()
  A.equal(saved(files, filename).annots.find(a => a.id === other.id)?.comment, 'Keep this on close')
  gate.resolve()
  A.equal(await undo, true)
  A.equal(saved(files, filename).annots.find(a => a.id === other.id)?.comment, 'Keep this on close')
})
await t('划线调色保留另一窗口的备注并尊重删除，跨页批注一起换色', async () => {
  for (const otherEdit of ['comment-first', 'comment-last', 'delete', 'delete-net-zero', 'delete-restore']) {
    const { files } = fakeHost()
    const filename = '.Markup.pdf.annot.json'
    const base = { ...A1, id: 'text-a', created: '2026-01-01', modified: '2026-01-01' }
    const secondPage = { ...base, id: 'text-b', page: 1 }
    files.set(filename, enc.encode(JSON.stringify({ version: 1, fingerprint: 'markup', annots: [base, secondPage], ink: {} })))
    const W1 = await load('src/store.ts'), W2 = await load('src/store.ts')
    const colors = await W1.acquire('Markup.pdf', 'markup'), other = await W2.acquire('Markup.pdf', 'markup')
    const recolor = async () => {
      A.equal(colors.recolor(new Set([base.id, secondPage.id]), '#2ea8e5'), true)
      if (otherEdit === 'delete-net-zero') colors.recolor(new Set([base.id]), base.color)
      if (otherEdit === 'delete-restore') colors.restore(colors.removeMany([base.id]))
      colors.flushNow()
      await colors.flush()
    }
    if (otherEdit === 'comment-last') await recolor()
    if (otherEdit.startsWith('delete')) other.remove(base.id)
    else {
      other.patch(base.id, { comment: 'Saved in the other reader' })
      other.data.annots[0].modified = base.modified
    }
    await other.flush()
    if (otherEdit !== 'comment-last') await recolor()
    const marks = saved(files, filename).annots
    A.equal(marks.find(a => a.id === secondPage.id)?.color, '#2ea8e5')
    if (otherEdit === 'delete' || otherEdit === 'delete-net-zero') A.equal(marks.some(a => a.id === base.id), false)
    else if (otherEdit === 'delete-restore') A.equal(marks.find(a => a.id === base.id)?.color, '#2ea8e5')
    else {
      const first = marks.find(a => a.id === base.id)
      A.equal(first.color, '#2ea8e5')
      A.equal(first.comment, 'Saved in the other reader')
    }
  }
})
await t('两个窗口同时改图形备注和样式，保留两边的修改', async () => {
  for (const noteWritesLast of [true, false]) {
    const { files } = fakeHost()
    const filename = '.Shape.pdf.annot.json'
    const shape = { id: 'rectangle-1', type: 'rectangle', version: 1, x: 40, y: 80, strokeColor: '#e03131' }
    files.set(filename, enc.encode(JSON.stringify({ version: 1, fingerprint: 'shape', annots: [], ink: { 0: [shape] } })))
    const W1 = await load('src/store.ts'), W2 = await load('src/store.ts')
    const note = await W1.acquire('Shape.pdf', 'shape'), style = await W2.acquire('Shape.pdf', 'shape')
    note.data.ink[0] = [{ ...shape, version: 2, versionNonce: 1, customData: { betterPdfNote: 'Calibration' } }]
    style.data.ink = { 1: [{ ...shape, version: 2, versionNonce: 2, x: 50, strokeColor: '#2b4acb' }] }
    const writers = noteWritesLast ? [style, note] : [note, style]
    for (const doc of writers) { doc.changed('ink'); await doc.flush() }
    const ink = saved(files, filename).ink
    A.equal(ink[0], undefined)
    A.equal(ink[1][0].strokeColor, '#2b4acb')
    A.equal(ink[1][0].customData.betterPdfNote, 'Calibration')
  }
})
await t('Web Locks 让同一份批注的并发写入逐次读取并合并', async () => {
  const { files } = fakeHost()
  const filename = '.Concurrent.pdf.annot.json'
  const element = { id: 's1', type: 'ellipse', version: 1, x: 10, y: 10, strokeColor: '#e03131' }
  files.set(filename, enc.encode(JSON.stringify({ version: 1, fingerprint: 'concurrent', annots: [], ink: { 0: [element] } })))
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const queue = new Map()
  const locks = { request(name, run) {
    const next = (queue.get(name) ?? Promise.resolve()).then(run)
    queue.set(name, next)
    return next
  } }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } })
  try {
    const W1 = await load('src/store.ts'), W2 = await load('src/store.ts')
    const a = await W1.acquire('Concurrent.pdf', 'concurrent'), b = await W2.acquire('Concurrent.pdf', 'concurrent')
    a.data.ink[0][0] = { ...element, version: 2, versionNonce: 1, customData: { betterPdfNote: 'Keep the note' } }
    b.data.ink[0][0] = { ...element, version: 2, versionNonce: 2, strokeColor: '#2b4acb' }
    a.changed('shape-note'); b.changed('ink')
    await Promise.all([a.flush(), b.flush()])
    const shape = saved(files, filename).ink[0][0]
    A.equal(queue.size, 1)
    A.equal(shape.strokeColor, '#2b4acb')
    A.equal(shape.customData.betterPdfNote, 'Keep the note')
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
    else delete globalThis.navigator
  }
})
await t('读不出来的旧文件又没能另存:整份只读,原件一个字节不动', async () => {
  const host = fakeHost()
  host.files.set('.G.pdf.annot.json', enc.encode('{ 坏'))
  host.failWrite = (p) => p.includes('.broken-')
  const S = await load('src/store.ts')
  const d = await S.acquire('G.pdf', 'fp-g')
  A.equal(d.readonly, true)
  d.add(A1); await d.flush()
  A.equal(dec.decode(host.files.get('.G.pdf.annot.json')), '{ 坏'); A.equal(host.files.size, 1)
})
await t('没存上的不算存了:关标签时再试,还不成就留在内存里,重开还在', async () => {
  const host = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('H.pdf', 'fp-h')
  host.failWrite = () => true
  d.add(A1); await d.flush()
  A.equal(d.dirty, true); A.equal(host.files.size, 0)
  S.release(d); await d.flush(); await new Promise((r) => setTimeout(r))
  const again = await S.acquire('H.pdf', 'fp-h')
  A.equal(again, d, '没存上的那份被丢了'); A.equal(again.data.annots.length, 1)
  host.failWrite = null
  S.release(again); await again.flush()
  A.equal(saved(host.files, '.H.pdf.annot.json').annots.length, 1)
})
await t('刚关又开:还在落盘的那份不被提前丢掉,两次的批注都在', async () => {
  const { files } = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('I.pdf', 'fp-i')
  d.add({ ...A1, text: '一' }); S.release(d)
  const d2 = await S.acquire('I.pdf', 'fp-i')
  A.equal(d2, d)
  d2.add({ ...A1, text: '二' }); S.release(d2)
  const d3 = await S.acquire('I.pdf', 'fp-i')
  await d3.flush()
  A.deepEqual(d3.data.annots.map((n) => n.text), ['一', '二']); A.deepEqual(saved(files, '.I.pdf.annot.json').annots.map((n) => n.text), ['一', '二'])
})
await t('认领只认指纹对得上的;新位置没落成之前,记的路径不改', async () => {
  const host = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('旧/J.pdf', 'fp-j'); d.add(A1); await d.flush(); await new Promise((r) => setTimeout(r))
  A.equal(host.seen()['fp-j'], '旧/.J.pdf.annot.json')
  host.failWrite = (p) => p.startsWith('新/')
  const moved = await S.acquire('新/J.pdf', 'fp-j'); await moved.flush()
  A.equal(moved.data.annots.length, 1); A.equal(host.seen()['fp-j'], '旧/.J.pdf.annot.json', '新位置没写成,却把记的路径改了')
  // 旧路径上现在是另一篇文档的批注:不认
  host.files.set('旧/.J.pdf.annot.json', enc.encode(JSON.stringify({ version: 1, fingerprint: 'fp-别的', annots: [{ ...A1, id: 'z', created: '', modified: '' }], ink: {} })))
  const S2 = await load('src/store.ts')
  A.equal((await S2.acquire('别处/J.pdf', 'fp-j')).data.annots.length, 0)
})
await t('窗口要关时的最后一写是同步发出去的(不等定时器、不等别的 Promise)', async () => {
  const host = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('K.pdf', 'fp-k')
  d.add(A1)
  let called = false
  const w = globalThis.ctx.app.writeBytes
  globalThis.ctx.app.writeBytes = (p, b) => { called = true; return w(p, b) }
  S.flushAllNow()
  A.equal(called, true); await 0
  A.equal(saved(host.files, '.K.pdf.annot.json').annots.length, 1)
})
await t('一次删几条再撤销:原样放回(id、评论都在),不重复放,删和放都马上落盘', async () => {
  const host = fakeHost()
  const S = await load('src/store.ts')
  const d = await S.acquire('U.pdf', 'fp-u')
  const a = d.add({ ...A1, comment: '留着' }), b = d.add(A1), c = d.add(A1)
  const gone = d.removeMany([a.id, c.id, 'nope'])
  A.deepEqual(gone.map((x) => x.id), [a.id, c.id])
  await d.flush()
  A.deepEqual(saved(host.files, '.U.pdf.annot.json').annots.map((x) => x.id), [b.id])
  d.restore(gone); d.restore(gone)
  await d.flush()
  const back = saved(host.files, '.U.pdf.annot.json').annots
  A.deepEqual(back.map((x) => x.id).sort(), [a.id, b.id, c.id].sort())
  A.equal(back.find((x) => x.id === a.id).comment, '留着')
})
await t('点没点中画上去的东西:线看距离,没填充的方框 / 圆只认边线,填了色的整块算,转过的按转回去算', async () => {
  const G = await load('src/geom.ts')
  const rect = { type: 'rectangle', x: 0, y: 0, width: 100, height: 60, backgroundColor: 'transparent' }
  A.ok(G.hits(rect, 50, 1, 4) && G.hits(rect, 102, 30, 4), '边线上该算中')
  A.ok(!G.hits(rect, 50, 30, 4), '没填充的方框里面不算中(里面的字要能选)')
  A.ok(!G.hits(rect, 120, 30, 4), '框外不算')
  A.ok(G.hits({ ...rect, backgroundColor: '#ffd43b' }, 50, 30, 4), '填了色的整块算')
  const el = { type: 'ellipse', x: 0, y: 0, width: 100, height: 60, backgroundColor: 'transparent' }
  A.ok(G.hits(el, 100, 30, 4) && G.hits(el, 50, 0, 4) && !G.hits(el, 50, 30, 4) && !G.hits(el, 2, 2, 4), '圆只认那一圈')
  const line = { type: 'line', x: 10, y: 10, width: 80, height: 40, strokeWidth: 1, points: [[0, 0], [80, 40]] }
  A.ok(G.hits(line, 50, 31, 4) && !G.hits(line, 50, 10, 4), '线看离线多远,不看外框')
  A.deepEqual(G.boundsOf({ x: 10, y: 10, points: [[0, 0], [-20, 5], [30, -8]] }), [-10, 2, 40, 15])
  // 转 90°:原来的上边线转到了右边(绕中心 50,30:点 (80,30) 转回去是 (50,0),在上边线上)
  A.ok(G.hits({ ...rect, angle: Math.PI / 2 }, 80, 30, 4) && !G.hits({ ...rect, angle: Math.PI / 2 }, 50, 1, 4), '转过的元素按转回去算')
})
await t('选区几何:同一行的碎块并成一条,分栏不连', async () => {
  const G = await load('src/geom.ts')
  const r = G.mergeLineRects([{ left: 0, top: 0, right: 40, bottom: 10 }, { left: 44, top: 1, right: 90, bottom: 11 }, { left: 300, top: 0, right: 340, bottom: 10 }, { left: 0, top: 20, right: 50, bottom: 30 }])
  A.deepEqual(r.map((x) => [x.left, x.right, x.top]), [[0, 90, 0], [300, 340, 0], [0, 50, 20]])
})

await t('Text markup keeps closely spaced rows separate even when their glyph boxes overlap', async () => {
  const { mergeLineRects } = await load('src/geom.ts')
  const first = { left: 10, top: 0, right: 45, bottom: 20 }
  const second = { left: 5, top: 14, right: 50, bottom: 34 }
  const third = { left: 10, top: 28, right: 45, bottom: 48 }
  A.deepEqual(mergeLineRects([third, first, second]), [first, second, third])
})

await t('Text markup keeps a raised script with its nearby row in staggered columns', async () => {
  const { mergeLineRects } = await load('src/geom.ts')
  const body = { left: 10, top: 6, right: 45, bottom: 26 }
  const script = { left: 45, top: -2, right: 50, bottom: 10 }
  const otherColumn = { left: 90, top: 0, right: 125, bottom: 22 }
  A.deepEqual(mergeLineRects([body, script, otherColumn]), [
    { left: 10, top: -2, right: 50, bottom: 26 },
    otherColumn,
  ])
})

await t('PDF points account for independent width and height rounding in the displayed page', async () => {
  const { pageAt } = await load('src/geom.ts')
  const frame = { left: 10, top: 20, right: 109, bottom: 219, width: 99, height: 199 }
  const viewport = { width: 100, height: 200, convertToPdfPoint: (x, y) => [x, 200 - y] }
  const page = { textLayer: { div: { getBoundingClientRect: () => frame } }, viewport }
  A.deepEqual(pageAt({ pagesCount: 1, getPageView: () => page }, frame.right, frame.bottom), { page: 0, x: 100, y: 0 })
})

await t('公式选区:正文/斜体/上标并成单行,桥接碎块不重叠,下一行和分栏保持分离', async () => {
  const { mergeLineRects } = await load('src/geom.ts')
  // Browser DOMRect coordinates are prototype getters, not enumerable own fields.
  const domRect = Object.create({ left: 0, right: 20, top: 10, bottom: 30 })
  A.deepEqual(mergeLineRects([domRect]), [{ left: 0, right: 20, top: 10, bottom: 30 }])
  const result = mergeLineRects([
    { left: 0, right: 20, top: 10, bottom: 30 },
    { left: 25, right: 45, top: 10, bottom: 30 },
    { left: 18, right: 28, top: 5, bottom: 17 },
    { left: 100, right: 120, top: 10, bottom: 30 },
    { left: 0, right: 45, top: 35, bottom: 55 },
  ])
  A.deepEqual(result, [
    { left: 0, right: 45, top: 5, bottom: 30 },
    { left: 100, right: 120, top: 10, bottom: 30 },
    { left: 0, right: 45, top: 35, bottom: 55 },
  ])
})

await t('外部 PDF:关闭首个标签后,另一个标签仍能保存;最后一条评论在吊销之前落盘', async () => {
  const { files } = fakeHost()
  const S = await load('src/store.ts')
  const scoped = () => {
    let live = true
    return { io: {
      async readBytes(p) { A.ok(live, 'read after revoke'); return files.get(p) ?? null },
      async writeBytes(p, bytes) { A.ok(live, 'write after revoke'); await new Promise((r) => setTimeout(r, 8)); files.set(p, bytes) },
    }, revoke() { live = false } }
  }
  const one = scoped(), two = scoped(), path = '/Downloads/Paper.pdf'
  const first = await S.acquire(path, 'external', one.io), second = await S.acquire(path, 'external', two.io)
  A.equal(first, second)
  await S.release(first, one.io); one.revoke()
  const a = second.add(A1); await second.flush()
  second.patch(a.id, { comment: 'last edit before close' })
  await S.release(second, two.io); two.revoke()
  A.equal(saved(files, '/Downloads/.Paper.pdf.annot.json').annots[0].comment, 'last edit before close')
  A.equal(second.dirty, false)
})

await t('关闭和重开同拍发生:活文档不被移出共享缓存或最后保存集合', async () => {
  fakeHost()
  const S = await load('src/store.ts')
  const first = await S.acquire('race.pdf', 'same')
  const [, reopened] = await Promise.all([S.release(first), S.acquire('race.pdf', 'same')])
  const another = await S.acquire('race.pdf', 'same')
  A.equal(reopened, another)
  A.equal(another.refs, 2)
  await S.release(reopened); await S.release(another)
})

// 插件自己存的「指纹 → 旁挂文件路径」存过却读不出来(宿主 reject,code = 'plugin-data-unreadable'):
// 认领不查、这张表不再存、只提示一次;批注本身照常落盘。旧宿主读不出来回 null:照常记、不提示。
const unreadable = () => Object.assign(new Error('plugin-data-unreadable'), { code: 'plugin-data-unreadable', reason: 'invalid-json' })
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
function seenHost(loadData) {
  const host = fakeHost()
  host.saves = []; host.notices = []
  globalThis.ctx.loadData = loadData
  globalThis.ctx.saveData = async (v) => { host.saves.push(JSON.parse(JSON.stringify(v))) }
  globalThis.ctx.notify = (m, o) => host.notices.push({ m, o })
  return host
}
/** 读不出来时的一整段:开一份、加批注、关掉;再开一份已有批注的;再开改了名的第一份。 */
async function blockedRun() {
  const h = seenHost(async () => { throw unreadable() })
  const S = await load('src/store.ts')
  const d = await S.acquire('旧/P.pdf', 'fp-p'); d.add(A1); await d.flush(); await S.release(d); await settle()
  h.files.set('.Q.pdf.annot.json', enc.encode(JSON.stringify({ version: 1, fingerprint: 'fp-q', annots: [], ink: {}, note: 'n.md' })))
  await S.acquire('Q.pdf', 'fp-q'); await settle()
  const moved = await S.acquire('新/P2.pdf', 'fp-p'); await moved.flush(); await settle()
  return { h, moved }
}
await t('位置记录存过却读不出来:打开、加批注、再开几份,插件数据一次都不写', async () => {
  const { h } = await blockedRun()
  A.equal(h.saves.length, 0, `写了 ${JSON.stringify(h.saves)}`)
})
await t('位置记录存过却读不出来:提示一次(级别 warning),再开几份不重复', async () => {
  const { h } = await blockedRun()
  A.equal(h.notices.length, 1, JSON.stringify(h.notices))
  A.equal(h.notices[0]?.m, tr('seen.unreadable')); A.equal(h.notices[0]?.o?.level, 'warning')
})
await t('位置记录存过却读不出来:提示中英都有,英文不夹汉字、不带路径', () => {
  const [zh, en] = MESSAGES['seen.unreadable'] ?? []
  A.ok(zh && en, '缺文案'); A.ok(!/[一-鿿]/.test(en)); A.ok(!/[/\\]/.test(zh + en), '文案里不写路径')
  const was = globalThis.ctx.getLocale
  globalThis.ctx.getLocale = () => 'en'
  try { A.equal(tr('seen.unreadable'), en) } finally { globalThis.ctx.getLocale = was }
})
await t('位置记录存过却读不出来:批注照常落盘;改了名的 PDF 不去认领,原处那份不动', async () => {
  const { h, moved } = await blockedRun()
  A.equal(saved(h.files, '旧/.P.pdf.annot.json').annots.length, 1, '批注本身没落盘')
  A.equal(moved.data.annots.length, 0, '读不出位置记录时不该按指纹认领')
  A.ok(!h.files.has('新/.P2.pdf.annot.json'), '没批注的新位置不该落文件')
  A.deepEqual([...h.files.keys()].sort(), ['.Q.pdf.annot.json', '旧/.P.pdf.annot.json'], '多写了别的文件')
})
await t('旧宿主(读不出来也回 null):照常记下位置、不提示', async () => {
  const h = seenHost(async () => null)
  const S = await load('src/store.ts')
  const d = await S.acquire('R.pdf', 'fp-r'); d.add(A1); await d.flush(); await settle()
  A.equal(h.saves.at(-1)?.seen?.['fp-r'], '.R.pdf.annot.json', JSON.stringify(h.saves))
  A.equal(h.notices.length, 0, JSON.stringify(h.notices))
})
await t('位置记录还没读回来时同时开两份 PDF:读回来之后存下原来的 + 两份新的', async () => {
  let release
  const gate = new Promise((r) => { release = r })
  const stored = { seen: { 'fp-old': '老/.old.pdf.annot.json' } }
  const h = seenHost(() => gate.then(() => JSON.parse(JSON.stringify(stored)))) // 真宿主每次读都是新解析的一份
  for (const n of ['X', 'Y']) h.files.set(`.${n}.pdf.annot.json`, enc.encode(JSON.stringify({ version: 1, fingerprint: `fp-${n}`, annots: [], ink: {}, note: 'n.md' })))
  const S = await load('src/store.ts')
  await Promise.all([S.acquire('X.pdf', 'fp-X'), S.acquire('Y.pdf', 'fp-Y')]); await settle()
  A.equal(h.saves.length, 0, '读回来之前就写了')
  release(); await settle()
  A.deepEqual(h.saves.at(-1)?.seen, { 'fp-old': '老/.old.pdf.annot.json', 'fp-X': '.X.pdf.annot.json', 'fp-Y': '.Y.pdf.annot.json' }, JSON.stringify(h.saves))
})

// ── 5. 目录(书签 → 目录页 → 字号;假文档,一行 = [字, x, y, 字号]) ──
const O = await load('./src/outline.ts')
let fp = 0
const fakePdf = (pages, { outline = null, dests = {} } = {}) => ({
  numPages: pages.length, fingerprints: [`fake-${++fp}`],
  getOutline: async () => outline, getDestination: async (k) => dests[k] ?? null, getPageIndex: async (ref) => ref.num,
  getPage: async (n) => ({ getTextContent: async () => ({ items: pages[n - 1].map(([str, x, y, h = 10]) => ({ str, transform: [h, 0, 0, h, x, y], height: h, width: str.length * h * 0.5 })) }) }),
})
const body = (y) => [`Plain body text that goes on for a while to set the body size ${y}`, 72, y]
await t('目录 ①:书签里的落点换成页 + 高度(XYZ / FitH / 具名落点),子项降一级', async () => {
  const pdf = fakePdf([[body(700)], [body(700)], [body(700)]], {
    outline: [{ title: 'Intro', dest: [{ num: 0 }, { name: 'XYZ' }, 0, 700, null], items: [{ title: 'Detail', dest: 'n1', items: [] }] }],
    dests: { n1: [{ num: 2 }, { name: 'FitH' }, 500] },
  })
  const toc = await O.buildOutline(pdf)
  A.equal(toc.source, 'bookmarks')
  A.deepEqual(toc.items, [{ title: 'Intro', level: 0, page: 0, top: 700, x: 0 }, { title: 'Detail', level: 1, page: 2, top: 500 }])
  A.equal(await O.buildOutline(pdf), await O.buildOutline(pdf), '同一指纹只算一次')
  // 在别处改过的同一份 PDF:原始 ID 不变、修改 ID 变了,目录要重算
  const edited = fakePdf([[body(700)]], { outline: [{ title: 'New', dest: [{ num: 0 }, { name: 'Fit' }], items: [] }, { title: 'Also', dest: [{ num: 0 }, { name: 'Fit' }], items: [] }] })
  pdf.fingerprints = ['same-doc', 'v1']; edited.fingerprints = ['same-doc', 'v2']
  await O.buildOutline(pdf)
  A.deepEqual((await O.buildOutline(edited)).items.map((i) => i.title), ['New', 'Also'])
})
await t('目录 ②:没有书签时读「Contents」页:按缩进分级、点线去掉、下标不吞后半句、印的页码换算成第几页(扉页上的同名字不算)', async () => {
  const pdf = fakePdf([
    [['Introduction to things', 72, 700, 24]],
    [['Contents', 72, 740, 24], ['1 Introduction 1', 72, 700], ['1.1 Background . . . . . . 2', 88, 680], ['2 Methods 4', 72, 660],
      ['2.1 Data . . . . 5', 88, 640], ['2.2 Length l', 88, 620], ['0', 150, 618.2, 7], ['and contraction . . . . 5', 160, 620]],
    [['1 Introduction', 72, 700, 20], body(650)], [['1.1 Background', 72, 600, 14], body(550)], [body(700)],
    [['2 Methods', 72, 700, 20], body(650)], [body(700), ['2.1 Data', 72, 500, 14], ['2.2 Length l and contraction', 72, 300, 14]],
  ])
  const toc = await O.buildOutline(pdf)
  A.equal(toc.source, 'contents'); A.equal(toc.contentsPage, 1)
  A.deepEqual(toc.items.map((i) => [i.title, i.level, i.page, i.top]), [
    ['1 Introduction', 0, 2, 720], ['1.1 Background', 1, 3, 614], ['2 Methods', 0, 5, 720], ['2.1 Data', 1, 6, 514], ['2.2 Length l and contraction', 1, 6, 314],
  ])
})
await t('目录 ③:都没有时按字号推:大两成以上算标题、最大两档分一 / 二级,折行的标题并成一条,每页都有的页眉不算', async () => {
  const head = ['My Book', 300, 760, 20]
  const pdf = fakePdf([
    [head, ['Chapter 1', 72, 700, 20], ['Getting started', 72, 676, 20], body(640), body(620)],
    [head, ['A first section', 72, 700, 14], body(660), body(640), ['x', 72, 600, 30]],
    [head, ['Chapter 2 Results', 72, 700, 20], body(660), ['Tiny caption', 72, 400, 8]],
  ])
  const toc = await O.buildOutline(pdf)
  A.equal(toc.source, 'fonts')
  A.deepEqual(toc.items.map((i) => [i.title, i.level, i.page]), [['Chapter 1 Getting started', 0, 0], ['A first section', 1, 1], ['Chapter 2 Results', 0, 2]])
  A.deepEqual(toc.items.map((i) => i.top), [720, 714, 720])
})
await t('目录 ③:「Chapter 1 / 2 / 3」这种只差数字的标题不当页眉去掉', async () => {
  const pdf = fakePdf([1, 2, 3, 4].map((n) => [[`Chapter ${n}`, 72, 700, 20], body(650), body(630)]))
  A.deepEqual((await O.buildOutline(pdf)).items.map((i) => i.title), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'])
})
await t('目录:半路读不出页(文档被关)的结果不进缓存,下次重算', async () => {
  const pdf = fakePdf([[['Contents', 72, 740, 24]], [body(700)]])
  let broken = true
  const real = pdf.getPage
  pdf.getPage = async (n) => { if (broken) throw new Error('destroyed'); return real(n) }
  const p1 = O.buildOutline(pdf)
  A.equal((await p1).source, 'none')
  broken = false
  const p2 = O.buildOutline(pdf)
  A.notEqual(p2, p1, '重算了'); A.equal(O.buildOutline(pdf), p2, '读全了的这次进了缓存')
})
await t('目录:当前一节 = 最后一个起点在探线之上的', () => {
  const items = [{ page: 0, top: 700 }, { page: 0, top: 300 }, { page: 2, top: 500 }]
  A.deepEqual([O.currentIndex(items, 0, 750), O.currentIndex(items, 0, 600), O.currentIndex(items, 1, 400), O.currentIndex(items, 2, 400), O.currentIndex(items, 2, null)], [-1, 0, 1, 2, 2])
})

// Discrete tool lifecycle: a cancelled/invalid gesture never consumes the tool.
const T = await load('src/toolSession.ts')
for (const tool of ['highlight', 'underline', 'shape']) {
  for (const navigation of ['select', 'hand']) await t(`一次工具:${tool}完成后回到${navigation}`, () => {
    const state = new T.ToolSession(); state.activate(navigation); state.activate(tool)
    A.equal(state.complete(tool), navigation); A.equal(state.active, navigation)
  })
  await t(`锁定工具:${tool}连续两次完成都不退出,Esc回之前抓手`, () => {
    const state = new T.ToolSession(); state.activate('hand'); state.activate(tool, true)
    A.equal(state.complete(tool), null); A.equal(state.complete(tool), null); A.equal(state.active, tool)
    A.equal(state.escape(), 'hand'); A.equal(state.locked, false)
  })
}
await t('持续工具:画笔与橡皮不被完成回调消费', () => {
  const state = new T.ToolSession()
  for (const tool of ['ink', 'eraser']) { state.activate(tool); A.equal(state.complete(tool), null); A.equal(state.active, tool) }
})
await t('迟到完成回调不能退出用户已经换到的工具', () => {
  const state = new T.ToolSession(); state.activate('shape'); state.activate('underline'); A.equal(state.complete('shape'), null); A.equal(state.active, 'underline')
})
await t('空/微小/删除/已有形状均不算新建成功', () => {
  const previous = new Set(['old']), rect = { id: 'new', type: 'rectangle', width: 30, height: 20 }
  A.equal(T.validNewShape(rect, previous), true)
  for (const patch of [{ id: 'old' }, { isDeleted: true }, { width: 0 }, { height: 1 }, { type: 'freedraw' }, { width: NaN }]) A.equal(T.validNewShape({ ...rect, ...patch }, previous), false)
  A.equal(T.validNewShape({ ...rect, type: 'line', width: 0, height: 20 }, previous), true)
})
await t('各工具记色独立,坏配置回缺省不传播非法CSS', () => {
  const colors = T.markColors({ highlight: '#FF6666', underline: '#2ea8e5', strike: 'url(secret)', text: null })
  A.equal(colors.highlight, '#ff6666'); A.equal(colors.underline, '#2ea8e5'); A.equal(colors.strike, '#ffd400'); A.equal(colors.text, '#ffd400')
  A.deepEqual(T.markColors(null), T.DEFAULT_MARK_COLORS)
})

console.log(fail.length ? `\n${fail.length} 项没过:${fail.join(';')}` : '\n全部通过')
process.exit(fail.length ? 1 : 0)
