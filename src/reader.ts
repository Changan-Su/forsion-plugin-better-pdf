// 一份打开着的 PDF:pdf.js 渲染 + 一条工具栏 + 页面上的批注层 + 选中浮条 / 批注卡。
// 批注列表、大纲、对话在宿主的右栏里(panel.ts),经 getActive()/subscribe 跟着「最近操作过的那份 PDF」走。
import { EventBus, PDFFindController, PDFLinkService, PDFViewer, ensureWorker, pdfjsLib } from './pdf'
import { acquire, release, baseOf, dirOf, isTextMarkup, type Annot, type AnnotDoc, type AnnotType, type TextMarkup } from './store'
import { paintSelection, selectionAnchor } from './selection'
import { markViewport, selectedTextRects, pageAt, quadBox, selectionToQuads, toPageBox, type PageQuads } from './geom'
import { icon } from './icons'
import { t } from './i18n'
import { tooltips } from './tooltips'
import { InkLayer, inkAvailable } from './ink'
import { ShapeActions } from './shapeActions'
import { isShape, visualBoundsOf, type ShapeEdit } from './shape'
import { exportAnnotated } from './export'
import { buildOutline, currentIndex, type Toc } from './outline'
import { ToolSession, isDiscrete, markColors, type PdfTool, type MarkTool } from './toolSession'
import { readReadingPosition, readingPositionKey, rememberReadingPosition, type ReadingPosition } from './readingPosition'

export const COLORS = ['#ffd400', '#ff6666', '#5fb236', '#2ea8e5', '#a28ae5']
type Tool = PdfTool
const TOOLS: [Tool, string][] = [
  ['hand', 'hand'], ['select', 'mouse-pointer-2'], ['highlight', 'highlighter'], ['underline', 'underline'], ['note', 'sticky-note'],
  ['text', 'type'], ['shape', 'shapes'], ['ink', 'pen-line'], ['eraser', 'eraser'],
]
/** 归白板层的三个工具:宿主没有白板层接口时不出现。 */
const BOARD_TOOLS: Tool[] = ['shape', 'ink', 'eraser']
/** 用得上「颜色」的工具:只有拿着它们时工具栏才出色点(选择、抓手、橡皮下点了色点什么都不变)。 */
const COLOR_TOOLS: Tool[] = ['highlight', 'underline', 'note', 'text']
/** 分栏很窄(XS_BELOW)时收进工具岛「⋯」的那几件;手上正拿着的那件照旧露在岛上。 */
const XS_FOLD: Tool[] = ['note', 'text', 'shape', 'eraser']
/** 工具的字母键,照宿主白板的来(V 选择、P / X 笔、E 橡皮、R O A L 四种形状、T 文字);高亮、下划线、便签是我们自己的,另取 H U N。
 *  白板层的工具由我们定死,引擎因此不认它自己的快捷键,得我们来接。数字键另算:按工具栏上的顺序,0 也是橡皮。 */
const KEY_TOOL: Record<string, [Tool, HostBoardShape?]> = {
  v: ['select'], h: ['highlight'], u: ['underline'], n: ['note'], t: ['text'], p: ['ink'], x: ['ink'], e: ['eraser'], 0: ['eraser'],
  r: ['shape', 'rectangle'], o: ['shape', 'ellipse'], a: ['shape', 'arrow'], l: ['shape', 'line'],
}
/** 写在按钮提示上的那个键。 */
export const TOOL_KEY: Record<string, string> = { select: 'V', highlight: 'H', underline: 'U', note: 'N', text: 'T', shape: 'R', ink: 'P', eraser: 'E', rectangle: 'R', ellipse: 'O', arrow: 'A', line: 'L' }

/** 调色盘之外、自己用取色器挑过的颜色:留最近三种,批注和手写共用。 */
const HEX = /^#[0-9a-f]{6}$/
const RECENT_KEY = 'forsion-pdf-reader.colors'
const MARK_COLORS_KEY = 'forsion-pdf-reader.tool-colors'
const markColorKey = (tool: MarkTool): string => `${MARK_COLORS_KEY}.${tool}`
let toolColors = markColors(null)
function readToolColors(): void {
  try {
    const legacy = localStorage.getItem(MARK_COLORS_KEY)
    let stored = markColors(null)
    try { stored = markColors(JSON.parse(legacy ?? 'null')) } catch { /* Retain the legacy entry. Picks are saved per tool. */ }
    for (const tool of Object.keys(stored) as MarkTool[]) {
      const color = localStorage.getItem(markColorKey(tool))
      if (color && HEX.test(color)) stored[tool] = color
    }
    toolColors = stored
  } catch { /* Keep the last readable colors when storage is unavailable. */ }
}
readToolColors()
let recent: string[] = []
try { recent = (JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown[]).filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, 3) } catch { /* 读不出来就当没挑过 */ }
function remember(c: string): void {
  recent = [c, ...recent.filter((x) => x !== c)].slice(0, 3)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)) } catch { /* 存不上:只记这一程 */ }
}
type AnnotationFields = Pick<Annot, 'color' | 'comment' | 'tags' | 'text'>
interface AnnotationEdit { id: string; before: Partial<AnnotationFields>; after: Partial<AnnotationFields> }
interface Step {
  board: boolean
  created?: Annot[]
  removed?: Annot[]
  annotationEdit?: AnnotationEdit
  shapeEdits?: ShapeEdit[]
  /** 笔尾橡皮擦掉的笔迹及形状由阅读器恢复。 */
  ink?: any[]
}
export const KIND_ICON: Record<AnnotType | 'ink', string> = {
  highlight: 'highlighter', underline: 'underline', strike: 'strikethrough', note: 'sticky-note', text: 'type', area: 'square-dashed', ink: 'pen-line',
}
const ZOOMS = ['page-width', 'page-fit', '0.5', '0.75', '1', '1.25', '1.5', '2', '3']
const TOUCH_SLOP = 8
const TOUCH_CONTROLS = 'button, input, select, label, textarea, [contenteditable], .pr-pop'
type TouchPoint = { x: number; y: number; time: number }
type Pinch = { page: HTMLElement; x: number; y: number; scale: number; distance: number }

/** 这次事件是不是发生在浮层里。按派发时的路径判断:浮层自己的处理函数可能已经把被点的那颗按钮换掉了,
 *  换掉之后它没有祖先,closest('.pr-pop') 会答「不在」,于是点「+ 标签」被当成点了页面空白。 */
const inPop = (ev: Event): boolean => ev.composedPath().some((n) => n instanceof HTMLElement && n.classList.contains('pr-pop'))
/** 宿主 2.13.8+:批注按 Amadeus 的 Markdown 写和看(公式、双链)。两个接口同一版到,只有编辑器的旧宿主不认 vault、还会画模式那一排。 */
export const richNotes = (): boolean => !!(ctx.ui?.mountMarkdown && ctx.ui.mountMarkdownEditor)
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const n2 = (x: number): string => x.toFixed(2)
const boxStyle = ([x, y, w, h]: number[]): string => `--x:${n2(x)};--y:${n2(y)};--w:${n2(w)};--h:${n2(h)}`
const annotationParts = '.pr-marks > [data-a], .pr-highlight > [data-a]'

function textMarks(
  type: AnnotType, viewport: ReturnType<typeof markViewport>, quads: number[][], color: string,
  attribute = '', selected = false,
): string {
  const cls = type === 'highlight' ? 'pr-hl' : type === 'underline' ? 'pr-ul' : 'pr-st'
  const selection = selected ? ' sel' : ''
  const fragments = quads.map((q) =>
    `<i class="${cls}${selection}" ${attribute} style="${boxStyle(quadBox(viewport, q))};--c:${color}"></i>`).join('')
  return type === 'highlight' ? `<div class="pr-highlight${selection}">${fragments}</div>` : fragments
}

const el = <T extends HTMLElement = HTMLElement>(html: string): T => {
  const d = document.createElement('template')
  d.innerHTML = html.trim()
  return d.content.firstElementChild as T
}

export function fmtTime(iso: string): string {
  const d = new Date(iso), now = new Date()
  const loc = ctx.getLocale?.() === 'en' ? 'en' : 'zh-CN'
  const hm = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === now.toDateString() ? t('card.today', { t: hm }) : `${d.toLocaleDateString(loc, { month: 'numeric', day: 'numeric' })} ${hm}`
}

// ── 哪份 PDF 是「当前的」:右栏的三个视图跟着它 ──────────────────────────────────────
const readers = new Set<Reader>()
let active: Reader | null = null
const activeSubs = new Set<() => void>()
export const getActive = (): Reader | null => active
export const onActive = (cb: () => void): (() => void) => { activeSubs.add(cb); return () => { activeSubs.delete(cb) } }
const setActive = (r: Reader | null): void => {
  if (active === r) return
  active = r
  for (const cb of [...activeSubs]) cb()
}
export const allReaders = (): Reader[] => [...readers]

export function syncMarkColors(event: StorageEvent): void {
  if (event.key === MARK_COLORS_KEY || event.key === null || event.key.startsWith(MARK_COLORS_KEY + '.')) {
    readToolColors()
    for (const reader of readers) reader.refreshMarkColor()
  }
}

/** 右栏的对话视图挂上之后登记在这里,「问 Tangu」经 quote 把引文递给它(owner 只用来认「是不是还是我登记的那一份」)。 */
export const chat: { owner: HostChatMount | null; folder: string | null; quote: ((text: string) => void) | null } = { owner: null, folder: null, quote: null }

/** 手写笔模式:笔一碰到页面就自动打开。开着的时候手指用于导航,笔和鼠标照常用当前的工具。 */
let penMode = false
/** 这一程见过手写笔(见过才在工具栏上放那颗开关)。 */
let penSeen = false
function setPenMode(on: boolean): void {
  if (penMode === on) return
  penMode = on
  for (const r of readers) {
    r.renderToolbar()
    if (!on) r.remountBoard() // 引擎自己也记着「见过笔」、从此不让手指画;关掉时重挂一次让它忘掉
  }
}

let panelOpened = false
/** 这个阅读器旁边有没有放面板的右栏。两种没有:
 *  ① 标签移到新窗口后的那个窗口 —— 三个面板没处放,开进主区会把 PDF 这个标签顶掉,面板自己也因为没有阅读器是空的;
 *  ② 阅读器开在对话旁边那一格里(聊天里点引用、Agent 把 PDF 摆上台)—— 右栏一开,那一格就被顶掉,PDF 反而看不见了。
 *  ponytail: ② 认的是宿主那一格的类名 .agent-desk(已发布的宿主上没有别的办法知道);宿主给出正式的「我在哪种容器里」之后换掉。 */
const SIDE_KEY = 'pdf-reader.side-tab'
let lastSideTab: 'toc' | 'thumbs' = 'toc'
try { if (localStorage.getItem(SIDE_KEY) === 'thumbs') lastSideTab = 'thumbs' } catch { /* 读不出来就用目录 */ }
/** 目录卡上次是开着还是收着(11-09):下次打开 PDF 照旧,但不播入场(只给用户刚点的那一下)。 */
const SIDE_OPEN_KEY = 'pdf-reader.side-open'
let lastSideOpen = false
try { lastSideOpen = localStorage.getItem(SIDE_OPEN_KEY) === '1' } catch { /* 读不出来就收着 */ }
/** 分栏窄于这个宽度(CSS px):点了目录 / 缩略图跳过去后卡片自动收起,免得挡着刚跳到的那页。 */
const SIDE_AUTOCLOSE_BELOW = 560
/** 分栏窄于这个宽度:页码只留「1 / 13」,工具岛只留常用五件、其余收进「⋯」。 */
const XS_BELOW = 400
/** 一个元素在滚动层里的纵向位置(offsetTop 一路加到 root;不受界面缩放影响)。 */
const offsetIn = (el: HTMLElement, root: HTMLElement): number => {
  let y = 0
  for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) y += n.offsetTop
  return y
}
const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
export const hasRight = (at?: Element | null): boolean => !!ctx.viewLocations?.includes('right') && !at?.closest('.agent-desk')
/** 把批注 / 对话开进右栏;没有右栏的地方什么都不做(对应的按钮也不出现)。目录在左边那栏(11-03 用户定),
 *  右栏的「大纲」视图还注册着(开着它的布局照旧能用),只是不再自动开出来。 */
export function openPanel(id: 'annots' | 'outline' | 'chat' = 'annots', at?: Element | null): void {
  if (!hasRight(at)) return
  const open = (v: string): void => ctx.openView(v, { location: 'right' })
  // 第一次:两个标签按「批注 / 对话」的顺序开出来,再回到要看的那个。
  if (!panelOpened) { open('annots'); if (ctx.tangu?.mountChat) open('chat') }
  panelOpened = true
  open(id)
}

/** 目录列表(左栏和右栏的「大纲」共用):一条一颗按钮,按级缩进;自动整理出来的在底下注明来源。 */
export function tocHtml(toc: Toc | null): string {
  if (!toc) return `<div class="pr-tocmsg">${esc(t('outline.building'))}</div>`
  if (!toc.items.length) return `<div class="pr-tocmsg">${esc(t('outline.empty'))}</div>`
  const note = toc.source === 'contents' ? t('outline.fromContents', { n: (toc.contentsPage ?? 0) + 1 }) : toc.source === 'fonts' ? t('outline.fromFonts') : ''
  return `<div class="pr-toclist">${toc.items.map((it, i) =>
    `<button class="pr-tocitem" data-act="toc" data-v="${i}" style="--l:${Math.min(it.level, 3)}" title="${esc(it.title)}">${esc(it.title || t('outline.untitled'))}</button>`).join('')}</div>` +
    (note ? `<div class="pr-tocnote">${esc(note)}</div>` : '')
}

export class Reader {
  readonly root: HTMLElement
  readonly container: HTMLElement
  readonly viewer: any
  private readonly eventBus: any
  readonly linkService: any
  pdf: any = null
  doc: AnnotDoc | null = null
  /** 选中的批注(点一条是一条,框选可以是好几条)。 */
  readonly sel = new Set<string>()
  private tool: Tool = 'select'
  private readonly toolSession = new ToolSession()
  private toolClick: { tool: Tool; at: number } | null = null
  private toolHold: ReturnType<typeof setTimeout> | null = null
  private heldClickUntil = 0
  private heldTool: Tool | null = null
  private log: Step[] = []
  private redoLog: Step[] = []
  private historyQueue: Promise<void> | null = null
  private historyRevision = 0
  private boardKeyStep: ReturnType<typeof setTimeout> | null = null
  private draftText: string | null = null
  private commentEdit: { id: string; before: string | undefined; after: string | undefined } | null = null
  /** 正按着的这一下(选择工具下的点选 / 框选、橡皮)。只认按下的那一个指针。 */
  private press: { id: number; x: number; y: number; lx: number; ly: number; onBoard: boolean; fromPicked: boolean; hit: string | null; shift: boolean; alt: boolean; erased: Set<string>; tail: boolean; inkGone: any[] } | null = null
  /** 抓手拖动中(抓手工具、按住空格、中键):按下时的位置和滚动位置。 */
  private pan: { id: number; x: number; y: number; sl: number; st: number; far: number } | null = null
  /** 空格按着:任何工具下临时当抓手,松开回原工具(白板的规矩)。 */
  private spaceHeld = false
  private panEnd = 0
  private readonly touches = new Map<number, TouchPoint>()
  private touchStart: PointerEvent | null = null
  private fingerStroke: number | null = null
  private replayedDown: PointerEvent | null = null
  private touchNavigated = false
  private touchBlocked = false
  private touchClickUntil = 0
  private pinch: Pinch | null = null
  private pinchFrame = 0
  private panVelocity: TouchPoint | null = null
  private flingFrame = 0
  private penPointer: number | null = null
  /** 换到橡皮之前手上的工具(E 键、手指连点两下再回去用)。 */
  private beforeEraser: Tool = 'select'
  private lastTap = 0
  /** 笔尾橡皮刚记过一手:引擎不知道这一手,它那边旧的「重做」还留着。账上没得重做时别再去叫引擎重做(会把早先撤销掉的东西翻回来)。 */
  private redoCut = false
  private colorPop: { dispose(): void } | null = null
  private get color(): string { return toolColors[this.colorTool()] }
  private set color(value: string) { this.setMarkColor(this.colorTool(), value) }
  private colorTool(): MarkTool { return COLOR_TOOLS.includes(this.tool) ? this.tool as MarkTool : 'highlight' }
  private setMarkColor(tool: MarkTool, value: string): void {
    if (!HEX.test(value)) return
    toolColors[tool] = value
    try { localStorage.setItem(markColorKey(tool), value) } catch { /* Keep the in-memory preference. */ }
    for (const reader of readers) reader.refreshMarkColor()
  }
  refreshMarkColor(): void {
    this.q('[data-act="tool-color"] .pr-color-current')?.style.setProperty('--c', this.color)
  }
  private dead = false
  private loading: Promise<void> = Promise.resolve()
  private readonly subs = new Set<() => void>()
  private readonly layers = new Map<number, HTMLElement>()
  private readonly mo: MutationObserver
  private readonly off: (() => void)[] = []
  private pop: HTMLElement | null = null
  private hostPop: { dispose(): void } | null = null
  private cardMd: { pop: HTMLElement; h: { getValue(): string; dispose(): void } } | null = null
  private hostMenu: (() => void) | null = null
  /** 宿主的划线条(新宿主才有);没有就照旧自己画浮条 .pr-selpop。 */
  private readonly bar: HostSelectionBarHandle | null
  private barShown = false
  /** 在页面里按下的那个指针。按在划线条上的那一下(条挂在 body 下、随即收起),松手常常落回页面:那不是一次新的选择。 */
  private downInPage: number | null = null
  /** 划线条上的取色器打开时那段选区(取色面板不挡操作,挑好之前选区可能已经换了);在阅读器里再按一下就作废。 */
  private pendingPick: { pages: PageQuads[]; text: string } | null = null
  private justMade = 0
  private thumbsBuilt = false
  /** 工具岛上那块高亮底现在停在哪(px);换工具时从这里滑过去。 */
  private indX: number | null = null
  /** 目录(打开后现算,见 outline.ts);null = 还在算。 */
  toc: Toc | null = null
  private tocStarted = false
  private tocAt = -1
  private sideTab = lastSideTab
  /** 宿主的分段控件(ctx.ui.mountControl,2.13.x+);没有就用自己画的两颗按钮。 */
  private sideSeg: { update(patch: { value?: string }): void; dispose(): void } | null = null
  private sideExit: ReturnType<typeof setTimeout> | null = null
  private sideRestored = false
  private ftoc: { refresh(): void; dispose(): void } | null = null
  private pendingGoto: { page: number; quote?: string } | null = null
  private readonly positionKey: string | null
  private pendingPosition: ReadingPosition | null
  private pagesLoaded = false
  /** 容器当前有尺寸、且页面已经按这个尺寸排过(由 ResizeObserver 维护)。 */
  private sized = false
  /** 查找条里现在这句是落点带来的引语(不是用户自己搜的):下一个不带引语的落点到了要把它撤掉。 */
  private quoteFind = false
  private selectionFrame = 0
  private askSession: { panel: { readonly isOpen: boolean }; enqueue(text: string): void; options: Parameters<HostExtendView['open']>[0] } | null = null
  readonly ink: InkLayer | null
  readonly shapeActions: ShapeActions

  constructor(host: HTMLElement, readonly pdfPath: string, private readonly io?: HostFileIO, private readonly extension?: HostExtendView) {
    this.positionKey = readingPositionKey(pdfPath, !!io)
    this.pendingPosition = readReadingPosition(this.positionKey)
    // 方案 A(11-03):工具和控件浮在页面上 —— 顶部一条透明的带子里放三块(左栏开关 / 居中的工具岛 / 查找与面板),
    // 底下两块(缩放 / 翻页);查找条从右上那块底下垂下来。带子本身不接指针,只有那几块接。
    this.root = el(`<div class="pr-root" data-tool="select">
      <div class="pr-body">
        <div class="pr-side ui-popover" hidden><div class="pr-sidetabs"></div><div class="pr-toc"></div><div class="pr-thumbs" hidden></div></div>
        <div class="pr-viewport">
          <div class="pr-container" tabindex="-1"><div class="pdfViewer"></div><div class="pr-anchors"></div></div>
          <div class="pr-board"></div>
          <div class="pr-state"></div>
          <div class="pr-toolbar"></div>
          <div class="pr-findbar pr-isle" hidden></div>
          <div class="pr-bottombar" hidden></div>
        </div>
      </div>
    </div>`)
    host.append(this.root)
    this.container = this.q('.pr-container')

    ensureWorker()
    this.eventBus = new EventBus()
    this.linkService = new PDFLinkService({ eventBus: this.eventBus })
    const find = new PDFFindController({ linkService: this.linkService, eventBus: this.eventBus })
    this.viewer = new PDFViewer({
      container: this.container, eventBus: this.eventBus, linkService: this.linkService, findController: find,
      annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE, // 批注是我们自己的层,pdf.js 的编辑器整个不用
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
      // ponytail: PDF 里已有便签的图标用宿主那份(public/pdfjs-annot);没有这份图的宿主上只是图标缺失,换成随包图标再说。
      imageResourcesPath: 'pdfjs-annot/',
    })
    this.linkService.setViewer(this.viewer)

    // pdf.js 重画一页时会清掉页里它不认识的子节点(缩放时每页都来一次):批注层被摘掉就当场挂回去,不等重画完,免得闪。
    this.mo = new MutationObserver((records) => {
      for (const m of records) for (const n of m.removedNodes) {
        if (n instanceof HTMLElement && n.classList.contains('pr-layer') && n.parentNode !== m.target) (m.target as HTMLElement).append(n)
      }
    })
    this.ink = inkAvailable() ? new InkLayer(this) : null
    this.shapeActions = new ShapeActions(this)
    this.off.push(() => this.shapeActions.dispose())
    // 共用的划线条:翻译、问 Tangu、别的插件的动作都在上面,我们的颜色 / 划线 / 批注是本视图的工具。
    // 文字层是我们自己摆的、只在选择工具下算数,所以不让宿主自己看选区(watch: false),由 onSelection 报。
    this.bar = ctx.ui?.mountSelectionBar?.(this.root, {
      view: 'pdf',
      watch: false,
      ask: (s) => this.ask(s.text, (selectionToQuads(this.viewer)[0]?.page ?? this.page - 1) + 1),
      source: () => ({ title: baseOf(this.pdfPath), path: this.pdfPath, page: this.page }),
    }) ?? null
    if (this.bar) this.off.push(() => this.bar!.dispose())

    this.renderToolbar()
    this.renderFindbar()
    this.setState('loading')
    this.bind()
    this.off.push(tooltips(this.root))
    readers.add(this)
    setActive(this)
    this.loading = this.load()
  }

  get fileIO(): HostFileIO { return this.io ?? ctx.app as HostFileIO }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T { return this.root.querySelector(sel) as T }

  subscribe(cb: () => void): () => void { this.subs.add(cb); return () => { this.subs.delete(cb) } }
  /** 通知右栏的视图重画(批注、选中、页码,或一页的笔迹小图有了变化)。 */
  emit(): void { for (const cb of [...this.subs]) cb() }

  /** 只选中一条时是它(批注卡、右栏列表跟着它走)。 */
  get selected(): string | null { return this.sel.size === 1 ? [...this.sel][0] : null }
  get page(): number { return this.viewer.currentPageNumber || 1 }
  get pageCount(): number { return this.pdf?.numPages ?? 0 }
  get folder(): string { return dirOf(this.pdfPath) }

  // ── 装载 ────────────────────────────────────────────────────────────────────────
  private setState(s: 'loading' | 'error' | 'ready'): void {
    const box = this.q('.pr-state')
    box.hidden = s === 'ready'
    box.setAttribute('role', s === 'error' ? 'alert' : 'status')
    box.setAttribute('aria-live', s === 'error' ? 'assertive' : 'polite')
    box.setAttribute('aria-atomic', 'true')
    box.setAttribute('aria-busy', s === 'loading' ? 'true' : 'false')
    box.innerHTML = s === 'error'
      ? `<span>${esc(t('state.error'))}</span><button class="pr-btn" data-act="retry" aria-label="${esc(t('state.retry'))}">${esc(t('state.retry'))}</button>`
      : esc(t('state.loading'))
    box.dataset.state = s
  }

  private async load(): Promise<void> {
    this.setState('loading')
    try {
      const bytes = await (this.io ?? ctx.app).readBytes!(this.pdfPath)
      if (!bytes) throw new Error('unreadable')
      // slice:pdf.js 会把缓冲区转移进 worker。
      // ponytail: 没配 cMap / 标准字体(和内置阅读器一样),极少数老式中日韩 PDF 的字会缺;真遇到再随包带。
      const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise
      if (this.dead) { void pdf.destroy(); return }
      this.pdf = pdf
      const doc = await acquire(this.pdfPath, pdf.fingerprints?.[0] ?? '', this.io)
      if (this.dead) { await release(doc, this.io); return }
      this.doc = doc
      this.off.push(doc.subscribe((what) => {
        if (!what) this.repaint()
        this.ink?.onDocChanged(what === 'shape-note')
        this.shapeActions.refresh()
        this.shapeActions.refreshPins()
        this.emit()
      })) // 只动了笔迹:各页的高亮 / 便签不用重画
      this.viewer.setDocument(pdf)
      this.linkService.setDocument(pdf, null)
      this.viewer.findController.setDocument(pdf)
      this.setState('ready')
      this.renderBottombar()
      if (this.sideOpen()) this.renderSide() // 文档到之前就恢复开着的卡:缩略图要等文档
      this.ink?.onDocReady()
      this.emit()
    } catch (e) {
      if (this.dead) return
      console.error('[pdf-reader] 打开失败', e)
      this.setState('error')
    }
  }

  // ── 事件 ────────────────────────────────────────────────────────────────────────
  private bind(): void {
    const { eventBus, container, viewer } = this
    const on = (target: EventTarget, type: string, fn: (e: any) => void, opts?: AddEventListenerOptions): void => {
      target.addEventListener(type, fn, opts)
      this.off.push(() => target.removeEventListener(type, fn, opts))
    }
    const savedScale = this.pendingPosition?.scale
    eventBus.on('pagesinit', () => { viewer.currentScaleValue = savedScale ?? 'page-width'; this.flushGoto() })
    eventBus.on('pagesloaded', () => { this.pagesLoaded = true; this.restoreReadingPosition() })
    for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) {
      on(this.root, type, () => { this.pendingPosition = null }, { capture: true, passive: true })
    }
    eventBus.on('pagerendered', (e: { pageNumber: number }) => {
      this.paintPage(e.pageNumber - 1); this.ink?.onPageRendered(e.pageNumber - 1)
      this.shapeActions.updatePins(e.pageNumber - 1)
      // 目录等第一页画出来再算:读字和画页走同一个 worker,先算会把第一屏拖慢。
      if (!this.tocStarted) { this.tocStarted = true; setTimeout(() => this.loadToc(), 0) }
    })
    eventBus.on('textlayerrendered', () => this.refreshSelection())
    eventBus.on('pagechanging', () => { this.syncBottombar(); this.syncThumbs(); this.emit() })
    eventBus.on('scalechanging', () => { this.syncBottombar(); this.closePop(); this.ink?.onZoom(); this.placeAnchors(); this.shapeActions.refresh() })
    eventBus.on('updateviewarea', ({ location }: { location?: { pageNumber: number; top: number; left: number } }) => {
      this.syncToc(location?.pageNumber, location?.top)
      if (!location || !this.positionKey || !this.pagesLoaded || this.pendingPosition || this.dead
        || !container.clientWidth || !container.clientHeight) return
      rememberReadingPosition(this.positionKey, { page: location.pageNumber, scale: String(viewer.currentScaleValue), top: location.top, left: location.left })
    })
    eventBus.on('updatefindmatchescount', (e: any) => this.syncFind(e.matchesCount))
    eventBus.on('updatefindcontrolstate', (e: any) => this.syncFind(e.matchesCount, e.state))

    // ⌘/Ctrl + 滚轮、触控板捏合(= 带 ctrlKey 的滚轮)缩放,以光标为中心。pdf.js 的组件包不带这一手。
    on(container, 'wheel', (ev: WheelEvent) => this.onWheel(ev), { passive: false })
    // 划线条是按当时的位置摆在视口上的:页面一滚就不在选区旁边了。
    on(container, 'scroll', () => { this.ink?.onScroll(); this.closePop(); this.refreshSelection(); this.shapeActions.refresh() }, { passive: true })
    on(container, 'pointerdown', (ev: PointerEvent) => { this.downInPage = ev.pointerId; this.onDown(ev) })
    on(container, 'pointerup', (ev: PointerEvent) => {
      const fromPage = !this.bar || this.downInPage === ev.pointerId
      if (this.downInPage === ev.pointerId) this.downInPage = null
      if (fromPage && !inPop(ev)) setTimeout(() => this.onSelection(), 0)
    })
    // 在页面里按下、拖到页面外才松手:也是一次选择(冒泡阶段,排在上面那条后面 —— 松在页面里的那一下上面已经处理并清掉了)。
    on(window, 'pointerup', (ev: PointerEvent) => {
      if (this.downInPage !== ev.pointerId) return
      this.downInPage = null
      if (this.bar) setTimeout(() => this.onSelection(), 0)
    })
    on(window, 'pointercancel', (ev: PointerEvent) => { if (this.downInPage === ev.pointerId) this.downInPage = null })
    on(container, 'click', (ev: MouseEvent) => this.onClick(ev))
    on(this.root, 'pointerdown', (ev: PointerEvent) => {
      setActive(this)
      // 点在浮层之外:收起浮层(点另一条批注、点「更多」按钮各有各的处理,不在这里收)。
      const tg = ev.target as HTMLElement
      if (this.pop && !inPop(ev) && !tg.closest('[data-a], [data-act="more"]')) this.closePop()
      this.hideBar() // 条在 body 下:按在这个阅读器里的任何地方都是「点到条外面」
      this.pendingPick = null
    }, { capture: true })
    on(this.root, 'focusin', () => setActive(this))
    on(document, 'pointerdown', (ev: PointerEvent) => {
      if (this.pop?.dataset.kind === 'mark-color' && !this.pop.contains(ev.target as Node)) this.closePop()
      if (!(ev.target as HTMLElement).closest?.('.pr-shape-ui')) this.shapeActions.closePanel()
    }, { capture: true })
    on(this.root, 'keydown', (ev: KeyboardEvent) => this.onKey(ev))
    // 捕获阶段:白板引擎的键盘处理挂在它自己的容器上,删除 / 撤销要赶在它前面看到。
    on(this.root, 'keydown', (ev: KeyboardEvent) => this.onKeyFirst(ev), { capture: true })
    // 空格松开可能已经不在这个阅读器里(焦点挪走了),在 window 上收;窗口失焦也收,免得卡在抓手上。
    on(window, 'keyup', (ev: KeyboardEvent) => { if (ev.key === ' ') this.setSpace(false) }, { capture: true })
    on(window, 'blur', () => {
      this.setSpace(false)
      this.resetTouch()
      this.penPointer = null
      this.pan = null
      delete this.root.dataset.panning
      const press = this.press
      if (press) this.endPress(new PointerEvent('pointercancel', { pointerId: press.id }))
    })
    // 中键在 Windows / Linux 上默认是自动滚动、在链接上是新标签打开:我们拿它拖页面,两样都拦下。
    on(this.q('.pr-viewport'), 'mousedown', (ev: MouseEvent) => { if (ev.button === 1) ev.preventDefault() }, { capture: true })
    on(this.q('.pr-viewport'), 'auxclick', (ev: MouseEvent) => { if (ev.button === 1) ev.preventDefault() }, { capture: true })
    // 拖页面是从 PDF 里的链接上开始的:松手那一下浏览器照样补一个 click,pdf.js 会跟着跳走。拖过了就吞掉它。
    on(this.q('.pr-viewport'), 'click', (ev: PointerEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }) => {
      const touchClick = ev.pointerType === 'touch' || ev.sourceCapabilities?.firesTouchEvents
      if (performance.now() - this.panEnd < 400 || (touchClick && performance.now() < this.touchClickUntil && this.isTouchSurface(ev.target))) {
        ev.preventDefault(); ev.stopPropagation()
      }
    }, { capture: true })
    // 白板层盖在页面上面,指针落在它身上时容器听不到:这几个在外层的捕获阶段听。
    const vp = this.q('.pr-viewport')
    // Forsion's drawers track bubbling touchstart independently of Pointer Events.
    // Keep PDF and ink contacts local while allowing controls to use their normal defaults.
    on(vp, 'touchstart', (ev: TouchEvent) => {
      if (ev.target instanceof Node && (container.contains(ev.target) || this.ink?.owns(ev.target))) ev.stopPropagation()
    }, { passive: true })
    on(vp, 'pointerdown', (ev: PointerEvent) => this.onPressDown(ev), { capture: true })
    on(window, 'pointermove', (ev: PointerEvent) => this.moveTouch(ev), { capture: true })
    on(vp, 'pointermove', (ev: PointerEvent) => this.onPressMove(ev), { capture: true })
    on(window, 'pointerup', (ev: PointerEvent) => this.onPressUp(ev), { capture: true })
    on(window, 'pointercancel', (ev: PointerEvent) => this.onPressUp(ev), { capture: true })
    on(vp, 'lostpointercapture', (ev: PointerEvent) => {
      if (!vp.hasPointerCapture(ev.pointerId)) this.onPressUp(ev)
    }, { capture: true })
    // Safari can emit its own pinch events, even on a surface with touch-action: none.
    for (const name of ['gesturestart', 'gesturechange']) {
      on(vp, name, (ev: Event) => { if (this.isTouchSurface(ev.target)) ev.preventDefault() }, { passive: false })
    }
    on(document, 'selectionchange', () => this.onSelChange())
    on(this.root, 'click', (ev: MouseEvent) => this.onAct(ev))
    const clearHold = (): void => { if (this.toolHold) clearTimeout(this.toolHold); this.toolHold = null }
    on(this.root, 'pointerdown', (ev: PointerEvent) => {
      clearHold()
      const button = (ev.target as HTMLElement).closest<HTMLElement>('[data-act="tool"]')
      const tool = button?.dataset.v as Tool
      if (ev.pointerType !== 'touch' || !button || !isDiscrete(tool)) return
      this.toolHold = setTimeout(() => { this.toolHold = null; this.heldClickUntil = performance.now() + 900; this.heldTool = tool; this.openToolMenu(button, tool) }, 500)
    })
    on(window, 'pointerup', clearHold); on(window, 'pointercancel', clearHold)
    on(this.root, 'contextmenu', (ev: MouseEvent) => {
      const button = (ev.target as HTMLElement).closest<HTMLElement>('[data-act="tool"]')
      if (!button || !isDiscrete(button.dataset.v as Tool)) return
      ev.preventDefault(); this.openToolMenu(button, button.dataset.v as Tool)
    })
    this.off.push(() => { clearHold(); this.colorPop?.dispose(); this.colorPop = null })
    on(this.root, 'change', (ev: Event) => this.onColor(ev))

    const ro = new ResizeObserver(() => {
      this.hideBar() // 切走标签页、拖分栏:条不跟着这个视图藏起来 / 挪走
      this.sized = container.clientHeight > 0
      // 窄处(对话旁那一格、分栏)工具岛挪到底下停靠,翻页挪到顶上居中,缩放收起(⌘ + 滚轮照样能缩)。
      if (container.clientWidth > 0) {
        const dockBelow = matchMedia('(pointer: coarse)').matches ? 860 : 660
        if (container.clientWidth < dockBelow) this.root.dataset.w = 'dock'; else delete this.root.dataset.w
        const xs = container.clientWidth < XS_BELOW
        if (xs !== ('xs' in this.root.dataset)) { if (xs) this.root.dataset.xs = ''; else delete this.root.dataset.xs; this.renderToolbar() }
        // 上次开着目录卡:分栏够宽才照旧打开(窄处一开就挡住半页),不播入场
        if (!this.sideRestored) { this.sideRestored = true; if (lastSideOpen && container.clientWidth >= SIDE_AUTOCLOSE_BELOW) this.setSide(true, false) }
      }
      if (this.sized) this.slideInd()
      if (this.dead || !this.pdf) return
      const cur = viewer.currentScaleValue
      if (cur === 'page-width' || cur === 'page-fit') viewer.currentScaleValue = cur
      this.ink?.syncViewport()
      this.shapeActions.refresh()
      if (this.sized) {
        this.flushGoto() // 在后台收到的落点,回到前台、页面按新尺寸排好之后再跳
        this.restoreReadingPosition()
      }
    })
    ro.observe(container)
    this.off.push(() => ro.disconnect())
  }

  onWheel(ev: WheelEvent, fromBoard = false): void {
    this.stopFling()
    if (!ev.ctrlKey && !ev.metaKey) {
      if (!ev.shiftKey && !fromBoard) return
      ev.preventDefault()
      const c = this.container
      const mode = ev.deltaMode
      const dx = ev.shiftKey ? ev.deltaX || ev.deltaY : ev.deltaX
      const dy = ev.shiftKey ? 0 : ev.deltaY
      if (mode === WheelEvent.DOM_DELTA_PAGE) {
        c.scrollBy(dx * c.clientWidth, dy * c.clientHeight)
      } else {
        const pixels = mode === WheelEvent.DOM_DELTA_LINE ? (parseFloat(getComputedStyle(c).lineHeight) || 16)
          : 1 / (c.currentCSSZoom || 1)
        c.scrollBy(dx * pixels, dy * pixels)
      }
      if (fromBoard) this.ink?.syncViewport() // 同一拍更新白板，不等 scroll 事件
      return
    }
    ev.preventDefault() // 不拦的话是整个界面被浏览器缩放
    if (!this.pdf || !ev.deltaY) return
    // pdf.js 拿「origin − 容器的 offsetLeft / offsetTop」当指针在容器里的位置(它以为自己占满整页、没有界面缩放)。
    // 换算成它那个口径,缩放才锚在指针下面,不往一边漂。
    const c = this.container, cr = c.getBoundingClientRect(), z = c.offsetWidth ? cr.width / c.offsetWidth : 1
    const origin = [(ev.clientX - cr.left) / z + c.offsetLeft, (ev.clientY - cr.top) / z + c.offsetTop]
    this.viewer.updateScale({ scaleFactor: Math.max(0.8, Math.min(1.25, Math.exp(-ev.deltaY / 200))), origin, drawingDelay: 200 })
  }

  private onKey(ev: KeyboardEvent): void {
    if (ev.key !== 'Escape' || ev.isComposing) return
    if (this.shapeActions.closePanel(true)) { ev.preventDefault(); ev.stopPropagation(); return }
    if (this.pop) this.closePop()
    else if (this.ink?.selectedShapes().length) this.ink.unpick()
    else if (!this.q('.pr-findbar').hidden) this.toggleFind(false)
    else if (this.sideOpen()) this.setSide(false)
    else if (this.tool !== this.toolSession.navigation || this.toolSession.locked) this.setTool(this.toolSession.escape())
    else if (this.sel.size) this.select(null)
    else return
    ev.stopPropagation()
  }

  /** 工具栏、浮条、批注卡、底栏上带 data-act 的按钮都从这里走。 */
  private onColor(ev: Event): void {
      const i = ev.target as HTMLInputElement
      if (!i.matches?.('input[type="color"][data-color]')) return
      const c = i.value.toLowerCase()
      remember(c)
      if (i.dataset.color === 'ink-color') { this.ink?.setColor(c); this.renderToolbar() } else this.pickColor(c, i)
      }

  private onAct(ev: MouseEvent): void {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]')
    if (!b || (!this.root.contains(b) && !this.pop?.contains(b))) return
    const v = b.dataset.v ?? ''
    switch (b.dataset.act) {
      case 'retry': this.loading = this.load(); break
      case 'tool': this.activateTool(v as Tool, ev); break
      case 'tool-menu': this.openToolMenu(b, this.tool); break
      case 'tool-color': this.openColors(b, this.color, c => { this.color = c; this.renderToolbar() }); break
      case 'roundness': this.ink?.setRoundness(v as 'sharp' | 'round'); this.renderToolbar(); break
      case 'color': this.pickColor(v, b); break
      case 'side': this.setSide(!this.sideOpen()); break
      case 'side-tab': this.setSideTab(v as 'toc' | 'thumbs'); break
      case 'toc': this.gotoToc(Number(v)); this.autoCloseSide(); break
      case 'find': this.toggleFind(this.q('.pr-findbar').hidden); break
      case 'find-prev': this.find(true, true); break
      case 'find-next': this.find(true, false); break
      case 'find-close': this.toggleFind(false); break
      case 'panel': openPanel('annots', this.root); break
      case 'more': this.openMore(b); break
      case 'zoom-in': this.viewer.increaseScale(); break
      case 'zoom-out': this.viewer.decreaseScale(); break
      case 'prev': this.viewer.currentPageNumber = Math.max(1, this.page - 1); break
      case 'next': this.viewer.currentPageNumber = Math.min(this.pageCount, this.page + 1); break
      case 'thumb': this.viewer.currentPageNumber = Number(v); this.autoCloseSide(); break
      case 'tools-more': this.openToolsMore(b); break
      case 'penmode': setPenMode(!penMode); break
      case 'pen': this.ink?.setPen(v); this.renderToolbar(); break
      case 'shape': this.ink?.setShape(v); this.renderToolbar(); break
      case 'ink-color': this.ink?.setColor(v); this.renderToolbar(); break
      case 'ink-width': this.ink?.setWidth(Number(v)); this.renderToolbar(); break
      case 'undo': this.undo(); break
      case 'redo': this.redo(); break
    }
  }

  // ── 工具栏 ──────────────────────────────────────────────────────────────────────
  renderToolbar(): void {
    // 提示上带快捷键(工具、形状才有);读屏念名字,键另写在 aria-keyshortcuts 上。
    const btn = (act: string, ic: string, title: string, on = false, v = ''): string => {
      const key = act === 'tool' || act === 'shape' ? TOOL_KEY[v] : ''
      return `<button class="pr-btn pr-tool${on ? ' on' : ''}" data-act="${act}" data-v="${v}" title="${esc(title)}${key ? ` (${key})` : ''}${act === 'tool' && isDiscrete(v as Tool) ? ` · ${esc(t('tool.discreteHint'))}` : ''}" aria-label="${esc(title)}"${key ? ` aria-keyshortcuts="${key}"` : ''}${on || act === 'penmode' ? ` aria-pressed="${on}"` : ''}>${icon(ic)}</button>`
    }
    const sep = '<span class="pr-sep"></span>'
    // 工具岛:抓手 | 选择 | 划线、便签、文字 | 形状、手写、橡皮,一组一道隔线;按钮角上印着它的字母键。
    const group = (k: Tool): number => (k === 'hand' ? 0 : k === 'select' ? 1 : BOARD_TOOLS.includes(k) ? 3 : 2)
    let last = -1
    const folded = this.foldedTools()
    const tools = this.tools().filter(([k]) => !folded.some(([f]) => f === k)).map(([k, ic]) => {
      const g = group(k), cut = last >= 0 && g !== last ? sep : ''
      last = g
      return cut + btn('tool', ic, t(`tool.${k}`), this.tool === k || (k === 'hand' && this.spaceHeld), k).replace('</button>', TOOL_KEY[k] ? `<i class="pr-key">${TOOL_KEY[k]}</i></button>` : '</button>')
    }).join('') + (folded.length ? sep + btn('tools-more', 'ellipsis', t('tool.moreTools')) : '')
    const inking = this.ink && BOARD_TOOLS.includes(this.tool)
    // 色点只在拿着用得上颜色的工具时出现:选择工具下那排点了只改「下一次高亮的颜色」,屏上什么都不变(用户 11-03 反馈)。
    // 选中的批注在它自己的卡上换色,选中的文字在划线条上换色。
    const mid = inking ? this.ink!.toolbarHtml(btn, sep) : COLOR_TOOLS.includes(this.tool) ? `<button class="pr-color-trigger" data-act="tool-color" title="${esc(t('tool.color'))}" aria-label="${esc(t('tool.color'))}" aria-haspopup="menu"><span class="pr-color-current" style="--c:${this.color}"></span>${icon('chevron-down', 12)}</button>` : ''
    const mode = isDiscrete(this.tool) && ctx.ui?.contextMenu && ctx.ui.popover ? btn('tool-menu', this.toolSession.locked ? 'lock' : 'unlock', t(this.toolSession.locked ? 'tool.kept' : 'tool.once'), this.toolSession.locked) : '<span class="pr-mode-placeholder" aria-hidden="true"></span>'
    // 整条重画,被点的那颗按钮也一起换掉 —— 键盘焦点原来在工具栏上的话会掉到 body 上,接下来的按键(快捷键、Esc、撤销、删除)就没人听了。
    // 重画之后还给同一颗按钮;它不在了(换了工具,那一排没了)就还给页面。
    const hadPalette = !!this.q('.pr-palette')
    const bar = this.q('.pr-toolbar'), f = document.activeElement as HTMLElement | null, had = !!f && bar.contains(f)
    // 「下一笔」的那一排(色点,或手写 / 形状的笔、颜色、粗细、撤销)浮在工具岛下面(pr-palette),不挤工具岛:换工具时岛不变宽、页面不跳。
    bar.innerHTML =
      `<span class="pr-group pr-isle pr-sidecap">${btn('side', 'panel-left', t(this.sideOpen() ? 'tool.sideClose' : 'tool.side'), this.sideOpen())}</span>` +
      `<span class="pr-group pr-isle pr-tools"><span class="pr-ind"></span>${tools}${mode}</span>` +
      `<span class="pr-group pr-isle pr-right">${btn('find', 'search', t('tool.find'), !this.q('.pr-findbar').hidden)}` +
      `${this.ink && (penSeen || navigator.maxTouchPoints > 0) ? btn('penmode', 'pen', t('tool.penMode'), penMode) : ''}${hasRight(this.root) ? btn('panel', 'panel-right', t('tool.panel')) : ''}${btn('more', 'ellipsis', t('tool.more'))}</span>` +
      (mid ? `<span class="pr-group pr-isle pr-palette">${mid}</span>` : '')
    if (mid && !hadPalette) this.q('.pr-palette')?.setAttribute('data-motion', 'enter')
    this.slideInd()
    if (had) (bar.querySelector<HTMLElement>(`[data-act="${f!.dataset.act}"][data-v="${f!.dataset.v ?? ''}"]`) ?? this.container).focus({ preventScroll: true })
  }

  /** 工具岛上的高亮底:停在手上那件工具下面;换了工具就从上一个位置滑过去(整条是重画的,所以位置自己记着)。 */
  private slideInd(): void {
    const isle = this.q('.pr-tools'), ind = isle.querySelector<HTMLElement>('.pr-ind')!
    const on = isle.querySelector<HTMLElement>(`.pr-tool[data-v="${this.spaceHeld ? 'hand' : this.tool}"]`)
    if (!on || !on.offsetWidth) { ind.hidden = true; return }
    const x = on.offsetLeft
    ind.style.width = `${on.offsetWidth}px`
    if (this.indX != null && this.indX !== x && !reduced()) {
      ind.style.transform = `translateX(${this.indX}px)`
      void ind.offsetWidth
      ind.style.transition = 'transform var(--pill-select-duration, 200ms) var(--ease-surface, cubic-bezier(0.22, 1, 0.36, 1))'
    }
    ind.style.transform = `translateX(${x}px)`
    this.indX = x
  }

  rememberColor(color: string): void { if (HEX.test(color)) remember(color) }

  /** 一排色点:固定的几种,后面跟着自己挑过的(最近三种;这条批注正用着的不在里面也补上),最后一颗是取色器,什么颜色都行。 */
  dotsHtml(current: string | null, act: string, colors = COLORS): string {
    const own = [...new Set([...(current && HEX.test(current) ? [current] : []), ...recent])].filter((c) => !colors.includes(c)).slice(0, 3)
    const custom = esc(t('tool.customColor'))
    return `<span class="pr-dots" role="group" aria-label="${esc(t('tool.color'))}">${[...colors, ...own].map((c) =>
      `<button class="pr-dot${c === current ? ' on' : ''}" data-act="${act}" data-v="${c}" style="--c:${c}" title="${c}" aria-label="${c}" aria-pressed="${c === current}"></button>`).join('')}` +
      `<label class="pr-dot pr-custom" title="${custom}"><input type="color" data-color="${act}" value="${own[0] ?? colors[0]}" aria-label="${custom}"></label></span>`
  }

  private tools(): [Tool, string][] { return TOOLS.filter(([k]) => this.ink || !BOARD_TOOLS.includes(k)) }

  /** 分栏很窄时收进「⋯」的工具。只在宿主能把菜单锚在按钮上时才收(旧宿主上照旧全摆出来)。 */
  private foldedTools(): [Tool, string][] {
    if (!('xs' in this.root.dataset) || !ctx.ui?.contextMenu || !ctx.ui.popover) return []
    return this.tools().filter(([k]) => XS_FOLD.includes(k) && k !== this.tool)
  }

  private openToolsMore(anchorBtn: HTMLElement): void {
    if (this.hostMenu) { this.closePop(); return }
    const folded = this.foldedTools()
    if (!folded.length || !ctx.ui?.contextMenu) return
    this.closePop()
    this.hostMenu = ctx.ui.contextMenu({ anchor: anchorBtn, align: 'end' },
      folded.map(([k, ic]) => ({ label: TOOL_KEY[k] ? `${t(`tool.${k}`)} (${TOOL_KEY[k]})` : t(`tool.${k}`), icon: ic, run: () => { this.setTool(k); this.container.focus({ preventScroll: true }) } })),
      // 菜单关掉时焦点跟着按钮一起没了:交回阅读区,快捷键、Esc、撤销才有人听
      { onClose: () => { this.hostMenu = null } })
  }

  /** 空格按下 / 松开。松开时正拖着的那一下照常拖完(pan 自己在抬起时收)。 */
  private setSpace(on: boolean): void {
    if (this.spaceHeld === on) return
    this.spaceHeld = on
    this.root.toggleAttribute('data-grab', on)
    this.shapeActions.refresh()
    this.renderToolbar()
  }

  /** 橡皮和上一个工具来回换(E 键、手写笔模式下手指连点两下):白板的规矩。 */
  private toggleEraser(): void { this.setTool(this.tool === 'eraser' ? this.beforeEraser : 'eraser') }

  private setTool(tool: Tool, locked = false): void {
    this.toolSession.activate(tool, locked)
    if (tool === 'eraser' && this.tool !== 'eraser') this.beforeEraser = this.tool
    this.tool = tool
    this.refreshSelection()
    this.root.dataset.tool = tool
    this.pendingPick = null
    this.closePop()
    this.ghost(null)
    if (this.press) { const p = this.press; this.press = null; this.repaint(); if (p.tail) this.endTail(p, []) } // 还按着就换了工具:这一下作废(擦到一半变淡的恢复原样;笔尾已经擦掉的笔迹照样记账,好撤销)
    if (tool !== 'select') this.select(null)
    this.ink?.setTool(tool)
    this.shapeActions.setGesture(false)
    this.shapeActions.setOutline(false)
    this.renderToolbar()
  }

  private activateTool(tool: Tool, ev: MouseEvent): void {
    if (performance.now() < this.heldClickUntil && tool === this.heldTool) { this.heldTool = null; return }
    this.heldTool = null
    const double = !!this.toolClick && this.toolClick.tool === tool && ev.timeStamp - this.toolClick.at < 400
    this.toolClick = double ? null : { tool, at: ev.timeStamp }
    this.setTool(tool, isDiscrete(tool) && double)
  }
  /** Called by successful markup/shape commits only; navigation and continuous drawing never auto-complete. */
  completeTool(tool: Tool): void {
    const next = this.toolSession.complete(tool)
    if (next) { this.toolClick = null; this.setTool(next) }
  }
  private openToolMenu(anchor: HTMLElement, tool: Tool): void {
    if (!isDiscrete(tool) || !ctx.ui?.contextMenu || !ctx.ui.popover) return
    this.closePop()
    this.hostMenu = ctx.ui.contextMenu({ anchor }, [
      { label: t('tool.once'), icon: 'mouse-pointer-2', run: () => this.setTool(tool) },
      { label: t('tool.kept'), icon: 'lock', run: () => this.setTool(tool, true) },
    ], { onClose: () => { this.hostMenu = null } })
  }
  private bindPalette(palette: HTMLElement, pick: (color: string) => void): void {
    palette.addEventListener('pointerdown', event => event.preventDefault())
    palette.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-act="palette"]')
      if (button?.dataset.v) pick(button.dataset.v)
    })
    palette.addEventListener('change', event => {
      const input = event.target as HTMLInputElement
      if (!input.matches('input[type="color"]')) return
      event.stopPropagation()
      remember(input.value)
      pick(input.value)
    })
  }

  private openColors(anchor: HTMLElement, current: string, pick: (color: string) => void): void {
    this.colorPop?.dispose()
    const mount = (box: HTMLElement): (() => void) => {
      const palette = el(`<div class="pr-pop pr-color-menu" data-hosted>${this.dotsHtml(current, 'palette')}</div>`)
      box.append(palette)
      this.bindPalette(palette, c => { pick(c); this.colorPop?.dispose(); this.colorPop = null })
      return () => palette.remove()
    }
    if (ctx.ui?.popover) {
      this.colorPop = ctx.ui.popover(anchor, { side: 'bottom', label: t('tool.color'), mount, onClose: () => { this.colorPop = null } })
    } else {
      const rect = anchor.getBoundingClientRect(), box = el('<div class="pr-pop" data-kind="palette"></div>')
      mount(box)
      this.showPop(box, { left: rect.left, top: rect.top, bottom: rect.bottom }, 'below')
      this.colorPop = { dispose: () => { box.remove(); if (this.pop === box) this.pop = null } }
    }
  }
  private openSelectionColors(type: TextMarkup, anchor: HTMLElement): void {
    const pages = selectionToQuads(this.viewer), text = this.selText()
    this.openColors(anchor, toolColors[type], c => { this.setMarkColor(type, c); this.markSelection(type, pages, text) })
  }

  private pickColor(c: string, from: HTMLElement): void {
    // 在选区浮条上选色会创建批注，批注卡内选色会更新已有批注。
    if (from.dataset.color === 'sel') { // 宿主划线条那一格替它点开的取色器:落在打开时的那段选区上,作废了就不落
      const p = this.pendingPick
      this.pendingPick = null
      if (p?.pages.length) { this.color = c; this.markSelection('highlight', p.pages, p.text); this.renderToolbar() }
      return
    }
    const kind = from.closest<HTMLElement>('.pr-pop')?.dataset.kind
    if (kind === 'sel') { this.color = c; this.markSelection('highlight'); this.renderToolbar(); return }
    if (kind === 'card') {
      const a = this.doc?.data.annots.find(annot => annot.id === this.selected)
      if (!a) return
      this.finishCommentEdit()
      this.editAnnotation(a, 'color', c)
      if (isTextMarkup(a.type)) this.setMarkColor(a.type, c)
      this.pop?.querySelector<HTMLElement>('.pr-color-current')?.style.setProperty('--c', c)
      // 重画这一排:刚用取色器挑的那种原来不在里面。被点的那颗跟着换掉了,键盘焦点还给新的那颗(不然掉到 body 上,Esc、撤销没人听)。
      const dots = this.pop!.querySelector('.pr-dots')!, had = dots.contains(document.activeElement)
      dots.outerHTML = this.dotsHtml(c, 'color')
      if (had) (this.pop!.querySelector<HTMLElement>('.pr-dot.on') ?? this.container).focus({ preventScroll: true })
      return
    }
    this.color = c
    this.renderToolbar()
  }

  // ── 页面上的批注层 ────────────────────────────────────────────────────────────────
  /** 一页的批注层:inset 0 铺在页内容盒上,位置以 PDF 页面单位写进变量,再由 pdf.js 的缩放系数换成像素。 */
  layerOf(i: number, create = true): HTMLElement | null {
    const div: HTMLElement | undefined = this.viewer.getPageView(i)?.div
    if (!div) return null
    let layer = this.layers.get(i)
    if (!layer) {
      if (!create) return null
      layer = el('<div class="pr-layer"><div class="pr-marks"></div></div>')
      this.layers.set(i, layer)
      this.mo.observe(div, { childList: true })
    }
    if (layer.parentNode !== div) div.append(layer)
    return layer
  }

  private paintPage(i: number): void {
    const layer = this.layerOf(i)
    const pv = this.viewer.getPageView(i)
    if (!layer || !pv || !this.doc) return
    const vp1 = markViewport(pv.viewport)
    const out: string[] = []
    for (const a of this.doc.data.annots) {
      if (a.page !== i) continue
      const sel = this.sel.has(a.id) ? ' sel' : ''
      const at = `data-a="${a.id}"`
      if (a.quads) {
        out.push(textMarks(a.type, vp1, a.quads, a.color, at, this.sel.has(a.id)))
      } else if (a.rect) {
        const b = toPageBox(vp1, a.rect[0], a.rect[1], a.rect[2], a.rect[3])
        if (a.type === 'note') out.push(`<button class="pr-note${sel}" ${at} style="${boxStyle(b)};--c:${a.color}" title="${esc(a.comment || t('kind.note'))}">${icon('sticky-note', 12)}</button>`)
        else if (a.type === 'text') out.push(`<div class="pr-text${sel}" ${at} style="${boxStyle(b)};--c:${a.color}" contenteditable="plaintext-only" spellcheck="false">${esc(a.text ?? '')}</div>`)
        else out.push(`<div class="pr-area${sel}" ${at} style="${boxStyle(b)};--c:${a.color}"></div>`)
      }
    }
    // 正在页面上打字的那个文字框不能被换掉(换掉就丢焦点):这时整页先不重画,失焦时再画。
    const marks = layer.firstElementChild as HTMLElement
    if (marks.contains(document.activeElement)) return
    marks.innerHTML = out.join('')
  }

  repaint(): void { for (const i of this.layers.keys()) this.paintPage(i) }

  // ── 指针:放便签 / 文字 ───────────────────────────────────────────────────────────
  private onDown(ev: PointerEvent): void {
    const target = ev.target as HTMLElement
    if (inPop(ev)) return
    if (document.activeElement !== this.container && !target.closest('[contenteditable], input, textarea')) this.container.focus({ preventScroll: true })
    if (ev.button === 0 && ev.pointerType !== 'touch' && this.placeTextNote(target, ev.clientX, ev.clientY)) ev.preventDefault()
  }

  private placeTextNote(target: Element, x: number, y: number): boolean {
    const tool = this.tool
    if ((tool !== 'note' && tool !== 'text') || !this.doc || target.closest('[data-a]')) return false
    const at = pageAt(this.viewer, x, y)
    if (!at) return false
    const a = this.doc.add({ type: tool, page: at.page, color: this.color, rect: [at.x, at.y, at.x, at.y], ...(tool === 'text' ? { text: '' } : {}) })
    if (tool === 'text') this.draftText = a.id
    else this.recordStep({ board: false, created: [a] })
    this.justMade = performance.now()
    this.setTool('select')
    this.select(a.id)
    if (tool === 'text') this.layerOf(at.page)?.querySelector<HTMLElement>(`.pr-text[data-a="${a.id}"]`)?.focus()
    else this.openCard(a.id, true)
    return true
  }

  private isTouchSurface(target: EventTarget | null): target is Element {
    return target instanceof Element && !target.closest(TOUCH_CONTROLS)
      && (this.container.contains(target) || !!this.ink?.owns(target))
  }

  private startTouch(ev: PointerEvent): void {
    if (!this.pdf || !this.isTouchSurface(ev.target)) return
    this.stopFling()
    const point = { x: ev.clientX, y: ev.clientY, time: ev.timeStamp }
    const onBoard = !!this.ink?.owns(ev.target)
    this.touches.set(ev.pointerId, point)
    ev.stopPropagation()
    if (this.touches.size === 1) {
      this.touchClickUntil = 0
      this.touchStart = ev
      this.touchBlocked = this.penPointer !== null || !!this.press
    }
    if (onBoard || penMode || this.touches.size > 1 || this.touchBlocked) ev.preventDefault()
    if (this.touchNavigated && !this.touchBlocked) this.captureTouch(ev.pointerId)
    if (this.touches.size !== 2 || this.touchBlocked || this.fingerStroke !== null) return
    this.touchNavigated = true
    this.panVelocity = null
    for (const id of this.touches.keys()) this.captureTouch(id)
    this.lastTap = 0
    this.closePop(); this.hideBar()
    const selection = window.getSelection()
    if (this.container.contains(selection?.anchorNode ?? null)) selection?.removeAllRanges()
    this.startPinch()
  }

  private captureTouch(id: number): void {
    // Capture on a stable element. pdf.js may replace the original text layer during a gesture.
    if (!this.touchStart?.isTrusted) return
    try { this.q('.pr-viewport').setPointerCapture(id) } catch { /* The contact ended before capture. */ }
  }

  private startPinch(): void {
    const [a, b] = this.touches.values()
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    if (distance < 1) return
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
    const page = document.elementsFromPoint(x, y)
      .find(e => e.classList.contains('page') && this.container.contains(e)) as HTMLElement | undefined
    const anchor = page ?? this.viewer.getPageView(this.page - 1)?.div
    const rect = anchor?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return
    // A page-relative anchor includes the movement of centered pages, even when they start narrower than the viewport.
    this.pinch = { page: anchor, x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height, scale: this.viewer.currentScale, distance }
  }

  private applyPinch(): void {
    this.pinchFrame = 0
    const pinch = this.pinch
    if (!pinch || !this.container.offsetWidth) return
    const [a, b] = this.touches.values()
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    const scale = Math.max(0.1, Math.min(25, Math.round(pinch.scale * distance / pinch.distance * 100) / 100))
    if (scale !== this.viewer.currentScale) {
      this.viewer.updateScale({ scaleFactor: scale / this.viewer.currentScale, drawingDelay: 120 })
    }
    const c = this.container, frame = pinch.page.getBoundingClientRect()
    const zoom = c.getBoundingClientRect().width / c.offsetWidth
    c.scrollBy((frame.left + pinch.x * frame.width - (a.x + b.x) / 2) / zoom,
      (frame.top + pinch.y * frame.height - (a.y + b.y) / 2) / zoom)
  }

  private finishPinch(): void {
    if (this.pinchFrame) {
      cancelAnimationFrame(this.pinchFrame)
      this.applyPinch()
    }
    this.pinch = null
  }

  private wantsFingerStroke(): boolean {
    return !penMode && !this.touchNavigated && BOARD_TOOLS.includes(this.tool) && !!this.ink?.owns(this.touchStart?.target ?? null)
  }

  private startFingerStroke(start: PointerEvent): void {
    // Wait for intent before giving the board a down event. A second contact can then claim the gesture without creating a dot.
    const down = new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, composed: true, pointerType: 'touch', isPrimary: start.isPrimary,
      pointerId: start.pointerId, clientX: start.clientX, clientY: start.clientY, button: 0, buttons: 1,
      pressure: start.pressure, width: start.width, height: start.height,
    })
    this.fingerStroke = start.pointerId
    this.replayedDown = down
    start.target?.dispatchEvent(down)
    this.replayedDown = null
  }

  private moveTouch(ev: PointerEvent): void {
    const previous = this.touches.get(ev.pointerId)
    if (ev.pointerType !== 'touch' || !previous || this.fingerStroke === ev.pointerId) return
    const point = { x: ev.clientX, y: ev.clientY, time: ev.timeStamp }
    this.touches.set(ev.pointerId, point)
    if (!this.touchBlocked && this.fingerStroke === null) {
      if (this.touches.size >= 2) {
        if (!this.pinch) this.startPinch()
        if (this.pinch && !this.pinchFrame) this.pinchFrame = requestAnimationFrame(() => this.applyPinch())
      } else if (this.touchNavigated || (this.touchStart && Math.hypot(point.x - this.touchStart.clientX, point.y - this.touchStart.clientY) >= TOUCH_SLOP)) {
        if (this.touchStart && this.wantsFingerStroke()) { this.startFingerStroke(this.touchStart); return }
        if (!this.touchNavigated) this.captureTouch(ev.pointerId)
        this.touchNavigated = true
        const c = this.container, zoom = c.getBoundingClientRect().width / c.offsetWidth || 1
        const dx = (previous.x - point.x) / zoom, dy = (previous.y - point.y) / zoom
        c.scrollBy(dx, dy)
        const dt = Math.max(8, point.time - previous.time)
        this.panVelocity = { x: dx / dt, y: dy / dt, time: point.time }
      }
    }
    ev.stopPropagation()
  }

  private endTouch(ev: PointerEvent): boolean {
    if (ev.pointerType !== 'touch' || !this.touches.has(ev.pointerId)) return false
    const up = ev.type === 'pointerup'
    const single = this.touches.size === 1
    const start = this.touchStart
    const tap = single && up && start?.pointerId === ev.pointerId && !this.touchNavigated && !this.touchBlocked
      && Math.hypot(ev.clientX - start.clientX, ev.clientY - start.clientY) < TOUCH_SLOP
    if (tap && start && this.wantsFingerStroke() && this.fingerStroke === null) {
      this.startFingerStroke(start)
      this.ink?.finishPointer(ev)
    }
    const stroke = this.fingerStroke === ev.pointerId
    if (stroke) {
      this.fingerStroke = null
      this.touchBlocked = true
    }
    if (this.pinch && [...this.touches.keys()].slice(0, 2).includes(ev.pointerId)) this.finishPinch()
    this.touches.delete(ev.pointerId)
    if (!this.pinch && this.touches.size >= 2 && this.touchNavigated && !this.touchBlocked) this.startPinch()
    if (this.touchNavigated || this.touchBlocked || !up) this.touchClickUntil = performance.now() + 400
    if (single) {
      const velocity = this.panVelocity
      this.resetTouch()
      if (up && velocity && ev.timeStamp - velocity.time < 70 && !reduced()) this.fling(velocity)
    }
    if (stroke) return false
    if (tap && start) this.tapTouch(start)
    // The whiteboard also listens on window. Releases for contacts it never received must stay here.
    ev.stopImmediatePropagation()
    return true
  }

  private tapTouch(start: PointerEvent): void {
    const { clientX: x, clientY: y } = start
    const onBoard = !!this.ink?.owns(start.target)
    if (penMode && onBoard && BOARD_TOOLS.includes(this.tool)) {
      if (this.lastTap && start.timeStamp - this.lastTap < 300) { this.lastTap = 0; this.toggleEraser(); return }
      this.lastTap = start.timeStamp
    }
    if (this.tool === 'select') {
      const shape = this.ink?.shapeAt(x, y)
      if (shape) { this.touchClickUntil = performance.now() + 400; this.revealShape(shape, false); return }
      this.ink?.unpick()
    }
    if (onBoard) {
      this.touchClickUntil = performance.now() + 400
      const under = document.elementsFromPoint(x, y).find(e => !this.ink?.owns(e))
      if (under && this.container.contains(under)) under.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y }))
    } else if (start.target instanceof Element) {
      if (!penMode && this.placeTextNote(start.target, x, y)) this.touchClickUntil = performance.now() + 400
      if (!penMode || this.tool === 'select') setTimeout(() => this.onSelection(), 0)
    }
  }

  private resetTouch(): void {
    this.stopFling()
    if (this.pinchFrame) cancelAnimationFrame(this.pinchFrame)
    this.pinchFrame = 0
    this.pinch = null
    this.touches.clear()
    this.touchStart = null
    this.fingerStroke = null
    this.panVelocity = null
    this.touchNavigated = this.touchBlocked = false
  }

  private stopFling(): void {
    if (this.flingFrame) cancelAnimationFrame(this.flingFrame)
    this.flingFrame = 0
  }

  private fling(velocity: TouchPoint): void {
    const c = this.container
    let x = Math.max(-2.5, Math.min(2.5, velocity.x)), y = Math.max(-2.5, Math.min(2.5, velocity.y))
    let last = performance.now()
    const frame = (now: number): void => {
      this.flingFrame = 0
      const dt = Math.min(now - last, 32)
      last = now
      const left = c.scrollLeft, top = c.scrollTop
      c.scrollBy(x * dt, y * dt)
      const friction = Math.exp(-dt / 130)
      x = Math.abs(c.scrollLeft - left) > 0 ? x * friction : 0
      y = Math.abs(c.scrollTop - top) > 0 ? y * friction : 0
      if (Math.hypot(x, y) > 0.08) this.flingFrame = requestAnimationFrame(frame)
    }
    this.flingFrame = requestAnimationFrame(frame)
  }

  // ── 一次按下到抬起:手写笔模式、橡皮擦批注、点选 / 框选、记撤销 ─────────────────────────
  private onPressDown(ev: PointerEvent): void {
    if ((ev.target as HTMLElement).closest?.('.pr-toolbar, .pr-findbar, .pr-bottombar, .pr-shape-ui, .pr-shape-pin, .pr-mark-colors')) return // 浮在页面上的几块不是页面
    if (ev.pointerType === 'touch' && ev !== this.replayedDown) { this.startTouch(ev); return }
    this.stopFling()
    if (ev.pointerType === 'pen' && this.isTouchSurface(ev.target)) {
      if (this.penPointer !== null && this.penPointer !== ev.pointerId) { ev.preventDefault(); ev.stopPropagation(); return }
      this.penPointer = ev.pointerId
      if (this.touches.size) { this.finishPinch(); this.touchBlocked = true; this.panVelocity = null }
      this.ink?.wake() // A pen without hover must also get the final viewport before its first sample.
      penSeen = true
      if (!penMode) setPenMode(true)
      if (ev.isTrusted) ev.target.setPointerCapture(ev.pointerId)
    }
    // 抓手:中键随时都是;抓手工具和按住空格时左键也是。按钮、浮层、输入框照常点。
    // 在视口的捕获阶段拦下,页面(选字、便签)和白板层(画)都收不到这一下。
    const grab = ev.button === 1 || (ev.button === 0 && (this.tool === 'hand' || this.spaceHeld))
    if (grab && !this.pan && !inPop(ev) && !(ev.target as HTMLElement).closest('button, input, select, label, textarea, [contenteditable], .pr-bottombar, .pr-palette')) {
      ev.preventDefault(); ev.stopPropagation()
      this.pan = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, sl: this.container.scrollLeft, st: this.container.scrollTop, far: 0 }
      this.root.dataset.panning = ''
      this.closePop(); this.hideBar()
      return
    }
    const onBoard = !!this.ink?.owns(ev.target)
    // The host temporarily leaves selection while clearing the underlying marquee.
    // Keep that transient tool from turning a quick second click into a pen stroke.
    if (onBoard && this.ink?.clearingSelection && ev.pointerType !== 'touch') {
      ev.preventDefault(); ev.stopPropagation(); return
    }
    // 笔尾的橡皮(指针事件里是 5 号键):按着的这一下当橡皮用,手上的工具不换 —— 白板的规矩。
    // 白板层的工具由我们定死,引擎因此不接这颗键(它会拿当前的笔照画)。所以这一下不给引擎看,批注和画上去的东西都由我们自己擦。
    // 已经是橡皮工具时照常交给引擎。
    const tailEnd = ev.pointerType === 'pen' && ev.button === 5
    if (this.press?.tail && onBoard) { ev.stopPropagation(); ev.preventDefault(); return } // 笔尾按着的时候,别的指针不许去动白板(那一手谁也不记账)
    if ((ev.button !== 0 && !tailEnd) || inPop(ev) || !this.doc || this.press) return
    const tail = tailEnd && this.tool !== 'eraser' && (onBoard || this.container.contains(ev.target as Node))
    if (tail) { ev.stopPropagation(); ev.preventDefault() } // preventDefault:落在字上时别开始选字
    this.ink?.take() // 上一手之后才冒出来的变化(引擎给一笔收尾)归上一手,不算进这一手
    const x = ev.clientX, y = ev.clientY
    this.press = { id: ev.pointerId, x, y, lx: x, ly: y, onBoard, fromPicked: !!this.ink?.nearPicked(x, y), hit: onBoard && !tail && this.tool === 'select' ? this.ink!.hitAt(x, y) : null, shift: ev.shiftKey, alt: ev.altKey, erased: new Set(), tail, inkGone: [] }
    if (tail) { this.root.dataset.tail = ''; this.closePop(); this.eraseAlong(x, y) }
    else if (this.tool === 'select') {
      this.shapeActions.setGesture(true)
      if (!onBoard) this.ink?.unpick()
      else { this.closePop(); if (!ev.shiftKey) this.selectMany([]) }
    } else if (this.tool === 'eraser' && onBoard) this.eraseAlong(x, y) // 只有按在白板层上才是在擦:底栏的按钮也在这块区域里,点它不能擦到它身后的批注
  }

  private onPressMove(ev: PointerEvent): void {
    const g = this.pan
    if (g && ev.pointerId === g.id) {
      ev.stopPropagation()
      const c = this.container, z = c.offsetWidth ? c.getBoundingClientRect().width / c.offsetWidth : 1 // 界面缩放下指针挪 1 像素 ≠ 滚 1 像素
      c.scrollLeft = g.sl - (ev.clientX - g.x) / z
      c.scrollTop = g.st - (ev.clientY - g.y) / z
      g.far = Math.max(g.far, Math.hypot(ev.clientX - g.x, ev.clientY - g.y))
      return
    }
    const p = this.press
    if (p?.tail && ev.pointerId === p.id) { ev.stopPropagation(); if (ev.buttons) this.eraseAlong(ev.clientX, ev.clientY) }
    else if (p) { if (p.onBoard && this.tool === 'eraser' && ev.pointerId === p.id && ev.buttons) this.eraseAlong(ev.clientX, ev.clientY) }
    else if (!ev.buttons && ev.pointerType !== 'touch') { if (ev.pointerType === 'pen') this.ink?.wake(); this.ink?.hover(ev.clientX, ev.clientY) } // 笔悬停:手写时缩放刚停,先把白板层叫醒
  }

  private onPressUp(ev: PointerEvent): void {
    if (this.endTouch(ev)) return
    if (this.penPointer === ev.pointerId) this.penPointer = null
    const g = this.pan
    if (g && ev.pointerId === g.id) {
      ev.stopPropagation()
      this.pan = null
      delete this.root.dataset.panning
      if (g.far > 4) this.justMade = this.panEnd = performance.now() // 拖完松手跟着的那一下 click 不算点批注、也不算点链接
      return
    }
    this.endPress(ev)
  }

  private endPress(ev: PointerEvent): void {
    const p = this.press
    if (!p || ev.pointerId !== p.id || this.dead) return
    this.press = null
    this.shapeActions.setGesture(false)
    if (p.tail) ev.stopPropagation()
    const cancelled = ev.type !== 'pointerup'
    if (cancelled) this.repaint() // 系统收走了这一下:不算数,变淡的批注恢复原样(笔尾已经擦掉的笔迹照样记账,好撤销)
    if (cancelled && !p.tail) return
    const moved = Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 4, tool = this.tool
    let gone: Annot[] = []
    if (!cancelled && (tool === 'eraser' || p.tail) && p.erased.size) gone = this.doc?.removeMany([...p.erased]) ?? []
    if (p.tail) { this.endTail(p, gone); return }
    if (tool === 'select' && p.onBoard && this.ink) {
      if (moved && p.alt) this.ink.clearPickedTracking()
      else if (p.hit && (!moved || !this.ink.wasPicked(p.hit))) this.ink.pick([p.hit], p.shift)
      else if (moved && !p.hit && !p.fromPicked) {
        // 框选:画上去的东西引擎自己选;批注由我们按同一个框来选(同一条规矩:要整个框住)。
        const r = { left: Math.min(p.x, ev.clientX), top: Math.min(p.y, ev.clientY), right: Math.max(p.x, ev.clientX), bottom: Math.max(p.y, ev.clientY) }
        this.ink.pick(this.ink.within(r), p.shift)
        this.selectMany([...(p.shift ? this.sel : []), ...this.annotsWithin(r)])
      } else if (!moved && !p.hit) this.ink.pick([], p.shift)
      this.shapeActions.setOutline(false)
    }
    // 引擎处理这次抬起的监听挂在 window 上、排在我们后面:等它处理完再看白板那边变了没有。
    setTimeout(() => {
      if (this.dead) return
      this.step(gone) // InkLayer reports successful discrete shapes after the engine finishes this gesture.
    }, 0)
  }

  /** 橡皮扫过的批注(从上一个采样点到这一点,隔几像素取一个点):先标淡,抬起时一起删。 */
  private eraseAlong(x: number, y: number): void {
    const p = this.press!
    const n = Math.max(1, Math.ceil(Math.hypot(x - p.lx, y - p.ly) / 4))
    for (let i = 1; i <= n; i++) {
      const px = p.lx + ((x - p.lx) * i) / n, py = p.ly + ((y - p.ly) * i) / n
      const layer = this.layers.get(pageAt(this.viewer, px, py)?.page ?? -1)
      for (const m of layer?.querySelectorAll<HTMLElement>(annotationParts) ?? []) {
        const r = m.getBoundingClientRect()
        if (px < r.left - 2 || px > r.right + 2 || py < r.top - 2 || py > r.bottom + 2) continue
        p.erased.add(m.dataset.a!)
        layer!.querySelectorAll(`[data-a="${m.dataset.a}"]`).forEach((e) => e.classList.add('erasing'))
      }
      if (p.tail) p.inkGone.push(...(this.ink?.eraseAt(px, py) ?? []))
    }
    p.lx = x; p.ly = y
  }

  /** 整个落在这块客户区矩形里的批注(跨几行的高亮要每一行都在里面)。 */
  private annotsWithin(r: { left: number; top: number; right: number; bottom: number }): string[] {
    const inside = new Map<string, boolean>()
    for (const m of this.container.querySelectorAll<HTMLElement>(annotationParts)) {
      const b = m.getBoundingClientRect(), id = m.dataset.a!
      inside.set(id, (inside.get(id) ?? true) && b.left >= r.left && b.top >= r.top && b.right <= r.right && b.bottom <= r.bottom)
    }
    return [...inside].filter(([, all]) => all).map(([id]) => id)
  }

  // ── 撤销 / 重做 ──────────────────────────────────────────────────────────────────
  /** 记下刚结束的这一手。白板那边变没变现问(返回它)。
   *  ponytail: 白板的撤销栈是引擎自己的,我们只记「这一手动没动过它」、撤销时叫它退一步;引擎不经指针和删除键的改动
   *  (方向键挪动之类)不在这本账上,混着撤销时先后可能差一步,不会丢东西。要逐条对上得等宿主把引擎的历史露出来。 */
  private recordStep(step: Step): void {
    this.historyRevision++
    this.log.push(step)
    this.redoLog.length = 0
    this.redoCut = !step.board
  }

  private step(removed: Annot[], ink?: any[]): boolean {
    const board = this.ink?.take() ?? false
    if (removed.length || board || ink?.length) this.recordStep({ removed, board, ink })
    return board
  }

  /** 笔尾橡皮这一手收尾。 */
  private endTail(p: NonNullable<Reader['press']>, removed: Annot[]): void {
    delete this.root.dataset.tail
    const board = this.ink?.take() ?? false
    if (!removed.length && !p.inkGone.length && !board) return
    this.recordStep({ removed, board, ink: p.inkGone })
    if (p.inkGone.length) this.redoCut = true
  }

  recordShapeEdit(shapeEdits: ShapeEdit[]): void { this.recordStep({ board: false, shapeEdits }) }
  recordInkDelete(ink: any[]): void { this.recordStep({ board: false, ink }) }

  private removeAnnotations(ids: string[]): Annot[] {
    for (const id of ids) this.sel.delete(id)
    return this.doc?.removeMany(ids) ?? []
  }

  private patchAnnotation(doc: AnnotDoc, annot: Annot, fields: Partial<AnnotationFields>): void {
    if (fields.color !== undefined && isTextMarkup(annot.type)) doc.recolor(new Set([annot.id]), fields.color)
    else doc.patch(annot.id, fields)
  }

  private editAnnotation<K extends keyof AnnotationFields>(annot: Annot, key: K, value: AnnotationFields[K]): void {
    if (!this.doc || Object.is(annot[key], value)) return
    const before = { [key]: annot[key] }, after = { [key]: value }
    this.recordStep({ board: false, annotationEdit: { id: annot.id, before, after } })
    this.patchAnnotation(this.doc, annot, after)
  }

  private applyAnnotationEdit(edit: AnnotationEdit, side: 'before' | 'after'): boolean {
    const doc = this.doc
    const annot = doc?.data.annots.find(a => a.id === edit.id)
    if (!doc || !annot) return false
    const expected = edit[side === 'before' ? 'after' : 'before']
    for (const key of Object.keys(expected) as (keyof AnnotationFields)[]) {
      if (JSON.stringify(annot[key]) !== JSON.stringify(expected[key])) return false
    }
    this.patchAnnotation(doc, annot, edit[side])
    return true
  }

  private editComment(id: string, value: string | undefined): void {
    const annot = this.doc?.data.annots.find(a => a.id === id)
    if (!this.doc || !annot || annot.comment === value) return
    this.commentEdit ??= { id, before: annot.comment, after: value }
    this.commentEdit.after = value
    this.doc.patch(id, { comment: value })
  }

  private finishCommentEdit(): void {
    this.cardMd?.h.getValue() // Host editors flush composed text before a history step is recorded.
    const edit = this.commentEdit
    this.commentEdit = null
    if (edit && edit.before !== edit.after) {
      this.recordStep({ board: false, annotationEdit: { id: edit.id, before: { comment: edit.before }, after: { comment: edit.after } } })
    }
  }

  private prepareHistoryAction(): void {
    this.closePop()
    if (document.activeElement?.closest('.pr-marks')) this.container.focus({ preventScroll: true })
  }
  undo(): void { this.changeHistory('before') }
  redo(): void { this.changeHistory('after') }

  private changeHistory(side: 'before' | 'after'): void {
    const run = () => this.replayHistory(side)
    const queued = this.historyQueue ? this.historyQueue.then(run) : run()
    if (!queued) return
    const done = queued.finally(() => { if (this.historyQueue === done) this.historyQueue = null })
    this.historyQueue = done
  }

  private replayHistory(side: 'before' | 'after'): void | Promise<void> {
    if (this.dead) return
    this.prepareHistoryAction()
    this.finishBoardKeyStep()
    const undoing = side === 'before'
    const from = undoing ? this.log : this.redoLog
    const s = from.pop()
    if (!s) {
      if (undoing) this.ink?.undo()
      else if (!this.redoCut) this.ink?.redo()
      return
    }

    const revision = this.historyRevision
    const apply = () => {
      if (s.shapeEdits) this.ink?.applyShapeEdits(s.shapeEdits, side)
      // Capture the current records so reversing removal restores any later edits.
      if (undoing) {
        if (s.created?.length) s.created = this.removeAnnotations(s.created.map(a => a.id))
        if (s.removed?.length) this.doc?.restore(s.removed)
        if (s.ink?.length) this.ink?.putBack(s.ink)
        if (s.board) this.ink?.undo()
      } else {
        if (s.created?.length) this.doc?.restore(s.created)
        if (s.removed?.length) s.removed = this.removeAnnotations(s.removed.map(a => a.id))
        if (s.ink?.length) s.ink = this.ink?.drop(s.ink) ?? s.ink
        if (s.board) this.ink?.redo()
      }
      if (s.annotationEdit && !this.applyAnnotationEdit(s.annotationEdit, side)) s.annotationEdit = undefined
      if (!undoing || revision === this.historyRevision) (undoing ? this.redoLog : this.log).push(s)
    }
    if (this.doc && (s.created?.length || s.removed?.length || s.annotationEdit)) {
      return this.doc.withLatestAnnotations(apply).then(didApply => {
        if (!didApply && revision === this.historyRevision) from.push(s)
      })
    }
    apply()
  }

  private finishBoardKeyStep(): void {
    if (this.boardKeyStep === null) return
    clearTimeout(this.boardKeyStep)
    this.boardKeyStep = null
    if (!this.dead) this.step([])
  }

  /** 白板重挂会丢弃它自己的历史，阅读器记录的操作继续有效。 */
  remountBoard(): void {
    const keep = (log: Step[]): Step[] => log.filter(s => s.created?.length || s.removed?.length || s.annotationEdit || s.ink?.length || s.shapeEdits?.length)
      .map(s => ({ ...s, board: false }))
    this.log = keep(this.log)
    this.redoLog = keep(this.redoLog)
    this.ink?.remount()
  }

  private onHistoryKey(ev: KeyboardEvent): boolean {
    const key = ev.key.toLowerCase()
    if (ev.isComposing || ev.defaultPrevented || (!ev.metaKey && !ev.ctrlKey) || (key !== 'z' && key !== 'y')
      || (ev.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return false
    ev.preventDefault()
    ev.stopPropagation()
    if (key === 'y' || ev.shiftKey) this.redo()
    else this.undo()
    return true
  }

  private onKeyFirst(ev: KeyboardEvent): void {
    const k = ev.key.toLowerCase()
    // 查找也得赶在引擎前面:焦点在白板上时(刚画过、刚点过空白)它把 ⌘/Ctrl+F 当成自己的「搜索画布」吃掉,而它在这里没有界面。
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && k === 'f') { ev.preventDefault(); ev.stopPropagation(); this.toggleFind(true); return }
    // Esc 也一样:焦点在白板上时引擎自己收下、不往上冒。我们有事可做(收浮层、关查找、回到选择工具)就先做并拦下;没事可做再给它(放下它选中的东西)。
    if (ev.key === 'Escape' && !ev.isComposing && this.shapeActions.closePanel(true)) { ev.preventDefault(); ev.stopPropagation(); return }
    if (ev.key === 'Escape' && this.ink?.owns(ev.target)) { this.onKey(ev); return }
    if ((ev.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
    // 空格 = 临时抓手。在捕获阶段拦下:焦点在白板层上时引擎也拿空格当抓手,它挪的是自己的画布、和页面对不上。
    // 焦点在按钮上时空格本是「按下按钮」,这里也拦:阅读器里空格只有这一个意思。
    if (ev.key === ' ' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.isComposing && !(ev.target as HTMLElement).closest?.('.pr-shape-ui button, .pr-shape-pin, .pr-mark-colors button')) { ev.preventDefault(); ev.stopPropagation(); if (!ev.repeat) this.setSpace(true); return }
    if (this.onHistoryKey(ev)) return
    if (k.startsWith('arrow') && (this.ink?.owns(ev.target) || this.ink?.selectedShapes().length)) {
      this.finishBoardKeyStep()
      const dx = k === 'arrowright' ? 1 : k === 'arrowleft' ? -1 : 0
      const dy = k === 'arrowdown' ? 1 : k === 'arrowup' ? -1 : 0
      if ((dx || dy) && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && this.ink?.nudgePicked(dx, dy)) {
        ev.preventDefault()
        ev.stopPropagation()
        return
      }
      this.boardKeyStep = setTimeout(() => this.finishBoardKeyStep(), 0)
    }
    if ((ev.metaKey || ev.ctrlKey) && (k === 'a' || k === 'd' || k === 'v') && this.ink?.owns(ev.target)) this.ink.clearPickedTracking()
    if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.repeat && !ev.isComposing) {
      // 数字键不算抓手(和白板一样,1 是选择)
      const [tool, shape] = /^[1-9]$/.test(k) ? [this.tools().filter(([x]) => x !== 'hand')[Number(k) - 1]?.[0]] : KEY_TOOL[k] ?? []
      if (tool && (this.ink || !BOARD_TOOLS.includes(tool))) {
        ev.preventDefault(); ev.stopPropagation()
        if (shape) this.ink!.setShape(shape)
        if (tool === 'eraser') this.toggleEraser()
        else if (this.tool !== tool) this.setTool(tool)
        else this.renderToolbar() // 还是这个工具,只是换了形状
        return
      }
    }
    if ((ev.key !== 'Delete' && ev.key !== 'Backspace') || this.tool !== 'select') return
    // 画上去的东西引擎自己删(这个按键接着会到它那里);选中的批注我们删。两边记成同一手。
    this.ink?.take()
    const ink = !this.ink?.owns(ev.target) && this.ink?.selectedShapes().length ? this.ink.removeSelectedShapes() : undefined
    if (ink?.length) { ev.preventDefault(); ev.stopPropagation() }
    const gone = this.doc?.removeMany([...this.sel]) ?? []
    if (gone.length) { this.sel.clear(); this.closePop() }
    setTimeout(() => { if (!this.dead) this.step(gone, ink) }, 0)
  }

  // ── 选中文字 ────────────────────────────────────────────────────────────────────
  private selText(): string { return (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ').trim() }

  private onSelection(): void {
    if (this.dead || !this.doc) return
    const sel = window.getSelection()
    const inside = sel && !sel.isCollapsed && sel.anchorNode && this.container.contains(sel.anchorNode) && (sel.anchorNode.parentElement?.closest('.textLayer'))
    if (!inside) { if (this.pop?.dataset.kind === 'sel') this.closePop(); this.hideBar(); return }
    if (this.tool === 'highlight' || this.tool === 'underline') { this.markWithPalette(this.tool); return }
    if (this.tool !== 'select') return
    const rects = selectedTextRects(this.container)
    if (!rects.length) return
    if (this.bar) { this.showBar(); return }
    // 没有共用划线条的宿主(2.13.3 及更早):自己画浮条。
    const markup = (['highlight', 'underline', 'strike'] as const).map(type => `<button class="pr-pbtn" data-pop="${type}" title="${esc(t(`tool.${type}`))}">${icon(type === 'highlight' ? 'highlighter' : type === 'strike' ? 'strikethrough' : 'underline', 14)}</button><button class="pr-pbtn" data-pop="${type}-color" aria-label="${esc(t('tool.color'))}">${icon('chevron-down', 12)}</button>`).join('')
    const b = (act: string, ic: string, tip: string, txt = ''): string => `<button class="pr-pbtn${txt ? ' txt' : ''}" data-pop="${act}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon(ic, 14)}${esc(txt)}</button>`
    const pop = el(`<div class="pr-pop pr-selpop" data-kind="sel">${markup}<span class="pr-sep"></span>${b('comment', 'sticky-note', t('sel.comment'))}<span class="pr-sep"></span>${b('copy', 'copy', t('sel.copy'))}${b('cite', 'text-quote', t('sel.cite'), t('sel.cite'))}${b('ask', 'message-circle', t('sel.ask'))}</div>`)
    pop.addEventListener('pointerdown', (e) => e.preventDefault()) // 点浮条不许把选区点没
    pop.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-pop]')?.dataset.pop
      if (!act) return
      const text = this.selText()
      const colorTool = act.endsWith('-color') ? act.slice(0, -6) : null
      if (isTextMarkup(colorTool)) this.openSelectionColors(colorTool, (e.target as HTMLElement).closest<HTMLElement>('[data-pop]')!)
      else if (isTextMarkup(act)) this.markWithPalette(act)
      else if (act === 'comment') { const [a] = this.markSelection('highlight'); if (a) { this.select(a.id); this.openCard(a.id, true) } }
      else if (act === 'copy') { void navigator.clipboard?.writeText(text); ctx.notify?.(t('copy.done')); this.closePop() }
      else if (act === 'cite') { this.cite({ page: selectionToQuads(this.viewer)[0]?.page ?? this.page - 1, text }); this.closePop() }
      else if (act === 'ask') { this.ask(text, this.page); this.closePop() }
    })
    const anchor = selectionAnchor(this.container, sel!.getRangeAt(0))
    if (anchor) this.showPop(pop, anchor, 'above')
  }

  /** 划线条上本视图的工具,和自己画的浮条是同一套:颜色点(含最近挑过的、取色器)、下划线、删除线、写批注、复制、复制引用。 */
  private barTools(): HostSelectionBarTool[] {
    return [
      ...(['highlight', 'underline', 'strike'] as const).map(type => ({ id: type, title: t(`tool.${type}`), icon: type === 'highlight' ? 'highlighter' : type === 'underline' ? 'underline' : 'strikethrough',
        run: () => { this.markWithPalette(type) }, menu: { title: t('tool.color'), open: (_selection: HostSelectionBarSelection, anchor: HTMLElement) => this.openSelectionColors(type, anchor) } })),
      { id: 'comment', title: t('sel.comment'), icon: 'annotate', run: () => { const [a] = this.markSelection('highlight'); if (a) { this.select(a.id); this.openCard(a.id, true) } } },
      { id: 'copy', title: t('sel.copy'), icon: 'copy', run: () => { void navigator.clipboard?.writeText(this.selText()); ctx.notify?.(t('copy.done')); this.closePop() } },
      { id: 'cite', title: t('sel.cite'), icon: 'cite', run: () => { this.cite({ page: selectionToQuads(this.viewer)[0]?.page ?? this.page - 1, text: this.selText() }); this.closePop() } },
    ]
  }

  private showBar(): void {
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).cloneRange() : null
    if (!range) return
    // Keep node endpoints, not a live Range: detaching a background tab collapses
    // browser ranges. A translation card must find its text again when it returns.
    const sc = range.startContainer, so = range.startOffset, ec = range.endContainer, eo = range.endOffset
    const getRect = () => {
      if (!this.container.contains(sc) || !this.container.contains(ec)) return null
      const current = document.createRange()
      try { current.setStart(sc, so); current.setEnd(ec, eo) } catch { return null }
      return selectionAnchor(this.container, current)
    }
    const rect = getRect()
    if (!rect) { this.hideBar(); return }
    this.bar!.update({ tools: this.barTools() })
    this.bar!.show({ text: this.selText(), rect, getRect })
    this.barShown = true
  }

  private syncBar(): void {
    if (this.barShown) this.showBar()
  }

  /** Coalesce drag/scroll/text-layer updates; native Selection remains authoritative. */
  private refreshSelection(): void {
    if (this.selectionFrame || this.dead) return
    this.selectionFrame = requestAnimationFrame(() => {
      this.selectionFrame = 0
      paintSelection(this.container, this.tool === 'select')
    })
  }

  /** 收起划线条(结果卡不跟着收:它点到外面自己会关)。 */
  private hideBar(): void {
    if (!this.barShown) return
    this.barShown = false
    this.bar?.hide()
  }

  /** 高亮 / 下划线工具下,选区每变一次就把「松手会得到的那几条」画出来(浏览器自己的选区蓝底这时是藏着的)。 */
  private onSelChange(): void {
    this.refreshSelection()
    this.syncBar()
    if (this.tool !== 'highlight' && this.tool !== 'underline') return
    const sel = window.getSelection()
    this.ghost(sel && !sel.isCollapsed && sel.anchorNode && this.container.contains(sel.anchorNode) ? selectionToQuads(this.viewer) : null)
  }
  private ghost(pages: PageQuads[] | null): void {
    for (const g of this.container.querySelectorAll('.pr-ghosts')) g.remove()
    const type = this.tool === 'highlight' ? 'highlight' : 'underline'
    for (const p of pages ?? []) {
      const viewport = this.viewer.getPageView(p.page)?.viewport
      if (!viewport) continue
      const vp1 = markViewport(viewport)
      this.layerOf(p.page)?.append(el(`<div class="pr-marks pr-ghosts">${textMarks(type, vp1, p.quads, this.color)}</div>`))
    }
  }

  private markWithPalette(type: TextMarkup): void {
    const doc = this.doc
    if (!doc) return
    const selection = window.getSelection()
    const anchor = selection?.rangeCount ? selectionAnchor(this.container, selection.getRangeAt(0)) : null
    const marks = this.markSelection(type)
    if (!marks.length || !anchor) return
    const palette = el(`<div class="pr-pop pr-color-menu pr-mark-colors" data-kind="mark-color" role="group" aria-label="${esc(t(`tool.${type}`))}">
      <span class="pr-mark-color-kind" aria-hidden="true">${icon(KIND_ICON[type], 15)}</span>${this.dotsHtml(marks[0].color, 'palette')}
    </div>`)
    const ids = new Set(marks.map(mark => mark.id))
    this.bindPalette(palette, color => {
      if (doc.recolor(ids, color)) this.setMarkColor(type, color)
      this.closePop()
    })
    this.showPop(palette, { ...anchor, centerX: (anchor.left + anchor.right) / 2 }, 'above')
    if (!this.root.contains(document.activeElement)) this.container.focus({ preventScroll: true })
  }

  /** 把当前选区变成批注，跨页时每页一条。 */
  private markSelection(type: TextMarkup, pages = selectionToQuads(this.viewer), text = this.selText()): Annot[] {
    const doc = this.doc
    if (!doc) return []
    const marks = pages.map((p, index) => doc.add({ type, page: p.page, color: toolColors[type], quads: p.quads, text: index === 0 ? text : '' }))
    if (marks.length) this.recordStep({ board: false, created: marks })
    window.getSelection()?.removeAllRanges()
    this.justMade = performance.now()
    this.closePop()
    if (marks.length && type !== 'strike') this.completeTool(type)
    return marks
  }

  // ── 点批注 → 批注卡 ───────────────────────────────────────────────────────────────
  private onClick(ev: MouseEvent): void {
    const target = ev.target as HTMLElement
    if (inPop(ev) || !this.doc || this.tool !== 'select') return
    if (performance.now() - this.justMade < 350 || !window.getSelection()?.isCollapsed) return
    let id = target.closest<HTMLElement>('[data-a]')?.dataset.a ?? null
    if (!id) {
      // 高亮 / 下划线不挡文字选取(pointer-events:none),所以点没点中它们按几何算。
      const at = pageAt(this.viewer, ev.clientX, ev.clientY)
      const hit = at && [...this.doc.data.annots].reverse().find((a) => a.page === at.page && a.quads?.some((q) => at.x >= q[0] - 1 && at.x <= q[2] + 1 && at.y <= q[1] + 1.5 && at.y >= q[5] - 1.5))
      id = hit ? hit.id : null
    }
    if (!id) { this.select(null); return }
    this.select(id)
    this.openCard(id, false)
  }

  select(id: string | null): void { this.selectMany(id ? [id] : []) }
  selectMany(ids: string[]): void {
    if (ids.length === this.sel.size && ids.every((i) => this.sel.has(i))) return
    this.sel.clear()
    for (const i of ids) this.sel.add(i)
    this.repaint()
    this.emit()
  }

  /** 右栏点一条批注:滚到它、选中它。 */
  reveal(id: string): void {
    const a = this.doc?.data.annots.find((x) => x.id === id)
    if (!a) return
    const y = a.quads?.length ? Math.max(...a.quads.map((q) => q[1])) : a.rect ? Math.max(a.rect[1], a.rect[3]) : 0
    this.viewer.scrollPageIntoView({ pageNumber: a.page + 1, destArray: [null, { name: 'XYZ' }, null, y + 90, null] })
    this.select(id)
  }

  revealShape(id: string, scroll = true): void {
    for (const [key, elements] of Object.entries(this.doc?.data.ink ?? {})) {
      const element = elements.find(e => e.id === id && isShape(e))
      if (!element) continue
      if (this.tool !== 'select') this.setTool('select')
      this.select(null)
      if (scroll) {
        const page = Number(key), vp = this.viewer.getPageView(page)?.viewport.clone({ scale: 1 })
        if (vp) {
          const [left, top] = visualBoundsOf(element)
          const [x, y] = vp.convertToPdfPoint(Math.max(0, left - 48), Math.max(0, top - 80))
          this.viewer.scrollPageIntoView({ pageNumber: page + 1, destArray: [null, { name: 'XYZ' }, x, y, null] })
        }
      }
      this.ink?.selectShape(id)
      if (this.ink) this.shapeActions.setOutline(true)
      return
    }
  }

  private anchorOf(id: string): { left: number; top: number; bottom: number; element: HTMLElement } | null {
    const els = [...this.container.querySelectorAll<HTMLElement>(`[data-a="${id}"]`)]
    if (!els.length) return null
    const element = els[els.length - 1]
    const r = element.getBoundingClientRect()
    return { left: r.left, top: r.top, bottom: r.bottom, element }
  }

  private openCard(id: string, focus: boolean): void {
    const a = this.doc?.data.annots.find((x) => x.id === id)
    const anchor = a && this.anchorOf(id)
    if (!a || !anchor) return
    const ib = (act: string, ic: string, tip: string): string => `<button class="pr-ibtn" data-pop="${act}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon(ic, 14)}</button>`
    const pop = el(`<div class="pr-pop pr-card" data-kind="card">
      <div class="pr-card-top"><button class="pr-color-trigger" data-pop="color-menu" aria-label="${esc(t('tool.color'))}" aria-haspopup="menu"><span class="pr-color-current" style="--c:${a.color}"></span>${icon('chevron-down', 12)}</button><span class="pr-flex"></span>${a.text || a.comment ? ib('cite', 'text-quote', t('sel.cite')) + ib('ask', 'message-circle', t('sel.ask')) : ''}${ib('delete', 'trash-2', t('card.delete'))}</div>
      <div class="pr-card-colors pr-color-menu" hidden></div>
      ${richNotes() ? '<div class="pr-card-body pr-card-md"></div>' : `<textarea class="pr-card-body" rows="2" placeholder="${esc(t('card.placeholder'))}"></textarea>`}
      <div class="pr-card-foot"><span class="pr-tags"></span><span class="pr-flex"></span><span>${esc(t('card.page', { n: a.page + 1 }))} · ${esc(fmtTime(a.created))}</span></div>
    </div>`)
    const body = pop.querySelector('textarea')
    const grow = (): void => { if (body) { body.style.height = 'auto'; body.style.height = `${Math.min(220, body.scrollHeight)}px` } }
    if (body) {
      body.value = a.comment ?? ''
      body.addEventListener('input', () => { this.editComment(id, body.value || undefined); grow() })
    }
    const cardBody = pop.querySelector<HTMLElement>('.pr-card-body')!
    cardBody.addEventListener('focusout', (event: FocusEvent) => {
      if (!cardBody.contains(event.relatedTarget as Node | null)) this.finishCommentEdit()
    })
    const tagsBox = pop.querySelector<HTMLElement>('.pr-tags')!
    const drawTags = (restoreFocus = false): void => {
      tagsBox.innerHTML = (a.tags ?? []).map((g, i) => `<button class="pr-tag" data-pop="untag" data-i="${i}" title="${esc(t('card.removeTag'))}">#${esc(g)}</button>`).join('') +
        `<button class="pr-tag add" data-pop="tag">${esc(t('card.addTag'))}</button>`
      if (restoreFocus) tagsBox.querySelector<HTMLElement>('[data-pop="tag"]')?.focus({ preventScroll: true })
    }
    drawTags()
    pop.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pop]')
      if (!b) return
      const act = b.dataset.pop
      if (act === 'color-menu') { const palette = pop.querySelector<HTMLElement>('.pr-card-colors')!; palette.hidden = !palette.hidden; if (!palette.hidden) palette.innerHTML = this.dotsHtml(a.color, 'color') }
      else if (act === 'delete') {
        this.closePop()
        const removed = this.removeAnnotations([id])
        if (removed.length) this.recordStep({ board: false, removed })
      }
      else if (act === 'cite') this.cite(a)
      else if (act === 'ask') this.ask([a.text, a.comment].filter(Boolean).join('\n\n'), a.page + 1)
      else if (act === 'untag') { this.finishCommentEdit(); this.editAnnotation(a, 'tags', (a.tags ?? []).filter((_, i) => i !== Number(b.dataset.i))); drawTags(true) }
      else if (act === 'tag') {
        const input = el<HTMLInputElement>(`<input class="pr-taginput" placeholder="${esc(t('card.tagPlaceholder'))}">`)
        b.replaceWith(input)
        input.focus()
        let closed = false
        const done = (keep: boolean, restoreFocus = false): void => {
          if (closed) return // 重画标签会把输入框摘掉,摘掉又触发一次失焦:只认第一次
          closed = true
          const v = input.value.trim().replace(/^#/, '')
          if (keep && v && !(a.tags ?? []).includes(v)) this.editAnnotation(a, 'tags', [...(a.tags ?? []), v])
          drawTags(restoreFocus)
        }
        input.addEventListener('keydown', (event) => {
          if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
          event.preventDefault()
          event.stopPropagation()
          done(event.key === 'Enter', true)
        })
        input.addEventListener('blur', () => done(true))
      }
    })
    if (focus) pop.dataset.autofocus = ''
    this.showPop(pop, anchor, 'below')
    if (!body && this.pop === pop) {
      // 公式、列表、[[双链]] 按 Amadeus 的写法渲染;存的仍是这段 Markdown 原文
      const h = ctx.ui!.mountMarkdownEditor!(pop.querySelector<HTMLElement>('.pr-card-md')!, {
        value: a.comment ?? '', label: t('card.placeholder'), modes: false, vault: true,
        onChange: (md) => this.editComment(id, md.trimEnd() || undefined),
      })
      this.cardMd = { pop, h }
      if (focus) h.focus()
    }
    grow()
    if (focus) body?.focus()
  }

  // ── 浮层 ────────────────────────────────────────────────────────────────────────
  /** 浮层放进滚动容器里(跟着页面滚),位置由客户区坐标换成容器内容坐标;客户区像素先除掉界面的整体缩放。 */
  private showPop(pop: HTMLElement, a: { left: number; top: number; bottom: number; element?: HTMLElement; centerX?: number }, prefer: 'above' | 'below'): void {
    this.closePop()
    if (ctx.ui?.popover && a.element) {
      this.pop = pop
      pop.dataset.hosted = ''
      pop.addEventListener('click', (e) => this.onAct(e))
      pop.addEventListener('change', (e) => this.onColor(e))
      pop.addEventListener('keydown', (e) => this.onHistoryKey(e), { capture: true })
      // Annotation marks are repainted while comments change. Keep a stable,
      // inert anchor outside the marks so typing cannot move the host card to (0, 0).
      const marker = document.createElement('span')
      marker.className = 'pr-popanchor'
      marker.setAttribute('aria-hidden', 'true')
      const cr = this.container.getBoundingClientRect(), z = cr.width / this.container.offsetWidth
      Object.assign(marker.style, { position: 'absolute', pointerEvents: 'none', left: `${(a.left - cr.left) / z + this.container.scrollLeft}px`, top: `${(a.top - cr.top) / z + this.container.scrollTop}px`, width: '1px', height: `${(a.bottom - a.top) / z}px` })
      this.container.append(marker)
      this.hostPop = ctx.ui.popover(marker, {
        side: prefer === 'above' ? 'top' : 'bottom',
        label: t('view.annots'),
        mount: (host) => { host.append(pop); const off = tooltips(pop); queueMicrotask(() => { if (this.pop === pop && pop.isConnected && pop.hasAttribute('data-autofocus')) pop.querySelector('textarea')?.focus({ preventScroll: true }) }); return () => { off(); marker.remove(); this.dropCardMd(pop) } },
        onClose: () => { if (this.pop === pop) { this.finishCommentEdit(); this.pop = null; this.hostPop = null; if (!this.dead) this.container.focus({ preventScroll: true }) } },
      })
      return
    }
    const c = this.container, cr = c.getBoundingClientRect()
    const z = c.offsetWidth ? cr.width / c.offsetWidth : 1
    c.append(pop)
    this.pop = pop
    const w = pop.offsetWidth, h = pop.offsetHeight
    const anchorX = a.centerX === undefined ? (a.left - cr.left) / z - 2 : (a.centerX - cr.left) / z - w / 2
    const x = Math.max(c.scrollLeft + 8, Math.min(anchorX + c.scrollLeft, c.scrollLeft + c.clientWidth - w - 8))
    const above = (a.top - cr.top) / z + c.scrollTop - h - 8, below = (a.bottom - cr.top) / z + c.scrollTop + 8
    const fitsAbove = above >= c.scrollTop + 4, fitsBelow = below + h <= c.scrollTop + c.clientHeight - 4
    const y = prefer === 'above' ? (fitsAbove || !fitsBelow ? above : below) : (fitsBelow || !fitsAbove ? below : above)
    pop.style.left = `${x}px`
    pop.style.top = `${Math.max(4, y)}px`
  }

  /** 批注卡里的宿主编辑器跟着那张卡走:卡关了(不管谁关的)就卸掉。 */
  private dropCardMd(pop?: HTMLElement): void {
    if (!this.cardMd || (pop && this.cardMd.pop !== pop)) return
    const { h } = this.cardMd
    this.cardMd = null
    h.dispose()
  }

  closePop(): void {
    this.colorPop?.dispose(); this.colorPop = null
    this.dropCardMd()
    this.finishCommentEdit()
    this.hideBar()
    const had = this.pop?.contains(document.activeElement)
    this.hostMenu?.(); this.hostMenu = null
    this.hostPop?.dispose(); this.hostPop = null
    this.pop?.remove()
    this.pop = null
    if (had && !this.dead) this.container.focus({ preventScroll: true }) // 焦点原来在浮层里:还给页面,不然删除 / 撤销这些按键没人听
  }

  private openMore(anchorBtn: HTMLElement): void {
    if (this.hostMenu) { this.closePop(); return }
    // 锚点重载和 popover 是宿主同一次加的;更早的宿主(2.13.7)只有 (x, y, items),传对象会同步抛错,菜单打不开
    if (ctx.ui?.contextMenu && ctx.ui.popover) {
      this.closePop()
      this.hostMenu = ctx.ui.contextMenu({ anchor: anchorBtn, align: 'end' }, [
        { label: t('more.export'), icon: 'download', run: () => { void exportAnnotated(this) } },
        { label: t('more.copyLink'), icon: 'link', run: () => { void navigator.clipboard?.writeText(`[[${baseOf(this.pdfPath)}#page=${this.page}]]`); ctx.notify?.(t('copy.done')) } },
      ], { onClose: () => { this.hostMenu = null } })
      return
    }
    if (this.pop?.dataset.kind === 'menu') { this.closePop(); return }
    const r = anchorBtn.getBoundingClientRect()
    const pop = el(`<div class="pr-pop pr-menu" data-kind="menu">
      <button data-pop="export">${icon('file-down', 14)}${esc(t('more.export'))}</button>
      <button data-pop="link">${icon('link', 14)}${esc(t('more.copyLink'))}</button>
    </div>`)
    pop.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-pop]')?.dataset.pop
      this.closePop()
      if (act === 'export') void exportAnnotated(this)
      else if (act === 'link') { void navigator.clipboard?.writeText(`[[${baseOf(this.pdfPath)}#page=${this.page}]]`); ctx.notify?.(t('copy.done')) }
    })
    this.showPop(pop, { left: r.right - 200, top: r.top, bottom: r.bottom }, 'below')
    // 没有宿主浮层的旧版本(2.13.7):这份菜单画在页面的滚动层里,浮在页面上的那几块盖在它上面 —— 摆到顶上那条带子(和查找条)下面。
    pop.style.top = `${this.container.scrollTop + 56 + (this.q('.pr-findbar').hidden ? 0 : 44)}px`
    pop.style.left = `${this.container.scrollLeft + this.container.clientWidth - pop.offsetWidth - 10}px`
  }

  /** 宿主送来的落点:带页码的链接(包括「复制引用」贴出去的那种)、聊天引用。
   *  页面还没排好、或者这个标签刚从后台回来还没按新尺寸排过(sized)就先记着。后一种是实测出来的:标签在后台时
   *  容器没有尺寸、页面被缩到最小;宿主切回标签的同一拍落点就到了,这时容器已经有高度,但页面还是缩着的、
   *  根本滚不动,pdf.js 随即把页码改回第 1 页。要等上面那个 ResizeObserver 把缩放重算过再跳。
   *  引语走查找:只在文字层上标出来,不写进文件;查找条跟着打开,看得见标的是什么,也关得掉。 */
  goto(page: number, quote?: string): void {
    this.pendingPosition = null // Explicit links and citations take precedence over reading history.
    if (!this.viewer.pagesCount || !this.sized) { this.pendingGoto = { page, quote }; return }
    this.viewer.currentPageNumber = Math.min(this.pageCount, Math.max(1, Math.trunc(page) || 1))
    const input = this.q<HTMLInputElement>('.pr-findinput'), open = !this.q('.pr-findbar').hidden
    if (quote) {
      input.value = quote
      this.quoteFind = true
      if (!open) this.toggleFind(true)
      this.find(false, false)
    } else if (this.quoteFind) {
      // 上一个落点带的引语还在找(或还标着):撤掉。不撤的话它晚一步找到,会把页面从这一页拉回那句话那里。
      this.quoteFind = false
      input.value = ''
      this.find(false, false)
      if (open) this.toggleFind(false)
    }
  }

  private flushGoto(): void {
    const g = this.pendingGoto
    this.pendingGoto = null
    if (g) this.goto(g.page, g.quote)
  }

  private restoreReadingPosition(): void {
    const saved = this.pendingPosition
    if (!saved || !this.pagesLoaded || !this.sized || !this.container.clientWidth || this.dead) return
    this.pendingPosition = null
    const pageNumber = Math.min(saved.page, this.pageCount)
    if (pageNumber !== saved.page) this.viewer.currentPageNumber = pageNumber
    else this.viewer.scrollPageIntoView({ pageNumber, destArray: [null, { name: 'XYZ' }, saved.left, saved.top, null], allowNegativeOffset: true })
    this.viewer.update()
  }

  // ── 查找 ────────────────────────────────────────────────────────────────────────
  private renderFindbar(): void {
    const b = (act: string, ic: string, tip: string): string => `<button class="pr-btn pr-tool" data-act="${act}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon(ic, 14)}</button>`
    const bar = this.q('.pr-findbar')
    const old = bar.querySelector('input')?.value ?? ''
    bar.innerHTML = `<input class="pr-findinput" type="search" placeholder="${esc(t('find.placeholder'))}"><span class="pr-findcount"></span>${b('find-prev', 'chevron-up', t('find.prev'))}${b('find-next', 'chevron-down', t('find.next'))}${b('find-close', 'x', t('find.close'))}`
    const input = bar.querySelector('input')!
    input.value = old
    input.addEventListener('input', () => { this.quoteFind = false; this.find(false, false) })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.find(true, e.shiftKey) } })
  }

  private toggleFind(open: boolean): void {
    const bar = this.q('.pr-findbar')
    if (open) bar.dataset.motion = 'enter'
    bar.hidden = !open
    if (open) { const i = bar.querySelector('input')!; i.focus(); i.select() }
    else { this.eventBus.dispatch('findbarclose', { source: this }); this.container.focus({ preventScroll: true }) }
    this.renderToolbar()
  }

  private find(again: boolean, previous: boolean): void {
    const query = this.q<HTMLInputElement>('.pr-findinput').value
    this.eventBus.dispatch('find', { source: this, type: again ? 'again' : '', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false })
  }

  private syncFind(count?: { current: number; total: number }, state?: number): void {
    const box = this.q('.pr-findcount')
    const has = !!this.q<HTMLInputElement>('.pr-findinput').value
    box.textContent = !has ? '' : state === 1 || (count && !count.total) ? t('find.none') : count ? `${count.current} / ${count.total}` : box.textContent
  }

  // ── 底栏:缩放 + 翻页 ─────────────────────────────────────────────────────────────
  private renderBottombar(): void {
    const bar = this.q('.pr-bottombar')
    bar.hidden = !this.pdf
    const zl = (v: string): string => (v === 'page-width' ? t('zoom.fitWidth') : v === 'page-fit' ? t('zoom.fitPage') : `${Math.round(parseFloat(v) * 100)}%`)
    bar.innerHTML = `<span class="pr-isle pr-zoomcap"><button class="pr-btn" data-act="zoom-out" title="${esc(t('zoom.out'))}" aria-label="${esc(t('zoom.out'))}">${icon('minus', 13)}</button>
      <select class="pr-zoomsel" title="${esc(t('zoom.title'))}" aria-label="${esc(t('zoom.title'))}">${ZOOMS.map((v) => `<option value="${v}">${esc(zl(v))}</option>`).join('')}<option value="custom" hidden></option></select>
      <button class="pr-btn" data-act="zoom-in" title="${esc(t('zoom.in'))}" aria-label="${esc(t('zoom.in'))}">${icon('plus', 13)}</button></span>
      <span class="pr-isle pr-pagecap"><button class="pr-btn" data-act="prev" title="${esc(t('page.prev'))}" aria-label="${esc(t('page.prev'))}">${icon('chevron-left', 14)}</button>
      <input class="pr-pageinput" title="${esc(t('page.input'))}" aria-label="${esc(t('page.input'))}" inputmode="numeric"><span class="pr-pagetotal"></span>
      <button class="pr-btn" data-act="next" title="${esc(t('page.next'))}" aria-label="${esc(t('page.next'))}">${icon('chevron-right', 14)}</button></span>`
    bar.querySelector('select')!.addEventListener('change', (e) => { this.viewer.currentScaleValue = (e.target as HTMLSelectElement).value })
    bar.querySelector('input')!.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      const n = parseInt((e.target as HTMLInputElement).value, 10)
      if (n >= 1 && n <= this.pageCount) this.viewer.currentPageNumber = n
      else this.syncBottombar()
    })
    this.syncBottombar()
  }

  private syncBottombar(): void {
    const bar = this.q('.pr-bottombar')
    const sel = bar.querySelector('select'), input = bar.querySelector('input')
    if (!sel || !input) return
    const cur = String(this.viewer.currentScaleValue ?? '')
    if (ZOOMS.includes(cur)) sel.value = cur
    else { const o = sel.querySelector<HTMLOptionElement>('option[value="custom"]')!; o.textContent = `${Math.round((this.viewer.currentScale || 1) * 100)}%`; sel.value = 'custom' }
    if (document.activeElement !== input) input.value = String(this.page)
    bar.querySelector('.pr-pagetotal')!.textContent = `/ ${this.pageCount || '…'}`
  }

  // ── 左栏:目录 / 缩略图 ──────────────────────────────────────────────────────────
  /** 目录卡开着(收起的退场途中算收着)。 */
  private sideOpen(): boolean {
    const side = this.q('.pr-side')
    return !side.hidden && !side.hasAttribute('data-lcl-exit')
  }

  /** 开 / 收目录卡(11-09 改悬浮,不再推开页面)。卡片带宿主 .ui-popover 的类,进退场挂宿主「弹出来的菜单」那张名单
   *  (进 ui-menu-enter、退 [data-lcl-exit] → ui-menu-exit;减少动态效果时宿主自己改成只淡)—— 插件不写关键帧。
   *  user = false:恢复上次的状态,不播入场(只给用户刚点的那一下)。 */
  private setSide(open: boolean, user = true): void {
    if (open === this.sideOpen()) return
    const side = this.q('.pr-side')
    if (user) { lastSideOpen = open; try { localStorage.setItem(SIDE_OPEN_KEY, open ? '1' : '0') } catch { /* 存不上:只记这一程 */ } }
    if (this.sideExit) { clearTimeout(this.sideExit); this.sideExit = null }
    if (open) {
      side.removeAttribute('data-lcl-exit')
      if (user) delete side.dataset.still; else side.dataset.still = ''
      side.hidden = false
    } else {
      delete side.dataset.still
      // 焦点还在卡里(点了目录条目、在卡里按 Esc):交回阅读区,不然卡一藏焦点掉到 body,快捷键没人听;用户已经点到别处就不抢
      if (side.contains(document.activeElement)) this.container.focus({ preventScroll: true })
      side.setAttribute('data-lcl-exit', '')
      const done = (): void => {
        if (this.sideExit) { clearTimeout(this.sideExit); this.sideExit = null }
        if (!side.hasAttribute('data-lcl-exit')) return // 退场途中又打开了
        side.removeAttribute('data-lcl-exit'); side.hidden = true
        this.syncFtoc() // 卡片收干净了,宿主的悬浮目录才接上
      }
      // 宿主没有这条退场规则(旧版本)或减少动态效果关掉了动画:没有 animationend,直接收
      if (getComputedStyle(side).animationName === 'none') done()
      else {
        const end = (e: Event): void => { if (e.target === side) { side.removeEventListener('animationend', end); done() } }
        side.addEventListener('animationend', end)
        this.sideExit = setTimeout(() => { side.removeEventListener('animationend', end); done() }, 400)
      }
    }
    this.renderToolbar()
    if (open) this.renderSide()
    this.syncFtoc()
  }

  /** 窄分栏里点了目录 / 缩略图:跳过去后收起卡片,别挡着刚跳到的那页。 */
  private autoCloseSide(): void {
    if (this.container.clientWidth > 0 && this.container.clientWidth < SIDE_AUTOCLOSE_BELOW) this.setSide(false)
  }

  private setSideTab(tab: 'toc' | 'thumbs'): void {
    this.sideTab = lastSideTab = tab
    try { localStorage.setItem(SIDE_KEY, tab) } catch { /* 存不上:只记这一程 */ }
    this.renderSide()
  }

  private renderSide(): void {
    const tab = this.sideTab, tabs = this.q('.pr-sidetabs')
    // 宿主的分段控件(和视图模式切换同一颗,滑块跟用户选的动效主题);旧宿主上用自己画的两颗按钮
    if (ctx.ui?.mountControl) {
      if (this.sideSeg) this.sideSeg.update({ value: tab })
      else {
        tabs.textContent = ''; tabs.classList.add('host')
        this.sideSeg = ctx.ui.mountControl(tabs, {
          type: 'segmented', value: tab, label: t('tool.side'),
          options: [{ value: 'toc', label: t('side.toc') }, { value: 'thumbs', label: t('side.thumbs') }],
          onChange: (v) => { if (v === 'toc' || v === 'thumbs') this.setSideTab(v) },
        })
      }
    } else {
      const b = (v: string, label: string): string =>
        `<button class="pr-sidetab${tab === v ? ' on' : ''}" role="tab" aria-selected="${tab === v}" data-act="side-tab" data-v="${v}">${esc(label)}</button>`
      tabs.setAttribute('role', 'tablist')
      tabs.innerHTML = b('toc', t('side.toc')) + b('thumbs', t('side.thumbs'))
    }
    this.q('.pr-toc').hidden = tab !== 'toc'
    this.q('.pr-thumbs').hidden = tab !== 'thumbs'
    if (tab === 'toc') this.renderToc()
    else this.buildThumbs()
  }

  private loadToc(): void {
    const pdf = this.pdf
    if (!pdf) return
    void buildOutline(pdf).then((toc) => {
      if (this.dead || this.pdf !== pdf) return
      this.toc = toc
      this.tocAt = -1
      if (!this.q('.pr-side').hidden && this.sideTab === 'toc') this.renderToc()
      this.placeAnchors()
      this.syncFtoc()
      this.emit()
    }, () => { if (!this.dead && this.pdf === pdf) { this.toc = { items: [], source: 'none' }; this.renderToc(); this.emit() } })
  }

  private renderToc(): void {
    const box = this.q('.pr-toc')
    if (this.q('.pr-side').hidden || this.sideTab !== 'toc') return
    box.innerHTML = tocHtml(this.toc)
    this.tocAt = -1
    this.syncToc(this.page, null)
  }

  /** 高亮当前这一节(pdf.js 的 updateviewarea 带着视口顶边落在哪页、页内 PDF 坐标的 y)。 */
  private syncToc(page: number | undefined, top: number | null | undefined): void {
    const items = this.toc?.items
    if (!items?.length || !page) return
    // 探线在视口顶边往下 64px(跳过去的标题停在 56px 处),换成 PDF 坐标:CSS 像素 = PDF 单位 × 缩放 × 4/3。
    const at = currentIndex(items, page - 1, top == null ? null : top - 64 / ((this.viewer.currentScale || 1) * 4 / 3))
    if (at === this.tocAt) return
    this.tocAt = at
    const box = this.q('.pr-toc')
    box.querySelector('.pr-tocitem.on')?.classList.remove('on')
    const b = box.querySelector<HTMLElement>(`.pr-tocitem[data-v="${at}"]`)
    b?.classList.add('on')
    if (b && !box.hidden && !this.q('.pr-side').hidden) b.scrollIntoView({ block: 'nearest' })
  }

  /** 跳到目录里第 i 条:标题停在离顶边一点的地方(上面浮着工具岛),两屏以内平滑滚过去,落地后那一行闪两下。 */
  gotoToc(i: number): void {
    const it = this.toc?.items[i], pv = it && this.viewer.getPageView?.(it.page)
    if (!it || !pv?.div) return
    const y = it.top == null ? 0 : pv.viewport.convertToViewportPoint(it.x ?? 0, it.top)[1]
    const c = this.container, to = Math.max(0, offsetIn(pv.div, c) + y - 56)
    c.scrollTo({ top: to, behavior: Math.abs(to - c.scrollTop) <= c.clientHeight * 2 && !reduced() ? 'smooth' : 'auto' })
    if (it.top == null) return
    pv.div.querySelector('.pr-flash')?.remove()
    const f = el(`<div class="pr-flash" style="top:${Math.max(0, y - 4)}px;height:${Math.round(Math.max(18, 22 * (this.viewer.currentScale || 1)))}px"></div>`)
    pv.div.append(f)
    // 闪两下、第二下弱一点(DESIGN 的 --flash-duration 1100ms;等滚动落地再闪)。减少动态效果:静静亮一下。
    if (reduced()) f.style.opacity = '0.6'
    else f.animate([{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0, offset: 0.45 }, { opacity: 0.7, offset: 0.68 }, { opacity: 0 }], { duration: 1100, delay: 250, easing: 'ease-in-out' })
    setTimeout(() => f.remove(), 1600)
  }

  /** 悬浮目录的锚点:一条一个空 div,按「页的位置 + 页内高度」放进滚动层,宿主的悬浮目录拿它们算当前节和轨道刻度。 */
  private placeAnchors(): void {
    const box = this.q('.pr-anchors'), items = this.toc?.items
    if (!items?.length || !this.ftoc) { box.textContent = ''; return }
    if (box.childElementCount !== items.length) box.innerHTML = items.map((_, i) => `<div data-i="${i}"></div>`).join('')
    // 先全部量完再一起写:边量边写的话每一项都会逼浏览器重新排一次版(缩放时每一步都走这里,降速 profile 里看得到)
    const tops = items.map((it) => {
      const pv = this.viewer.getPageView?.(it.page)
      if (!pv?.div) return null
      const y = it.top == null ? 0 : pv.viewport.convertToViewportPoint(it.x ?? 0, it.top)[1]
      return offsetIn(pv.div, this.container) + y
    })
    tops.forEach((top, i) => { if (top != null) (box.children[i] as HTMLElement).style.top = `${top}px` })
  }

  /** 左栏收着时,页面左边浮一条宿主的悬浮目录(没有这个接口的宿主上就不出现);左栏开着时目录已经在那儿,不重复。 */
  private syncFtoc(): void {
    const want = !!this.toc && this.toc.items.length >= 2 && this.q('.pr-side').hidden && !!ctx.ui?.mountFloatingToc
    if (!want) { this.ftoc?.dispose(); this.ftoc = null; this.placeAnchors(); return }
    this.ftoc ??= ctx.ui!.mountFloatingToc!(this.q('.pr-viewport'), {
      scrollContainer: this.container, contentRoot: this.q('.pr-anchors'), selector: '[data-i]', label: t('side.toc'), topOffset: 56,
      itemFromElement: (n) => {
        const i = Number(n.dataset.i), it = this.toc?.items[i]
        return it ? { text: it.title, level: it.level + 1, onSelect: () => this.gotoToc(i) } : null
      },
    })
    this.placeAnchors()
    this.ftoc.refresh()
  }

  private buildThumbs(): void {
    if (this.q('.pr-side').hidden || this.thumbsBuilt || !this.pdf) { this.syncThumbs(); return }
    this.thumbsBuilt = true
    const wrap = this.q('.pr-thumbs'), pdf = this.pdf
    wrap.innerHTML = Array.from({ length: pdf.numPages }, (_, i) => `<button class="pr-thumb" data-act="thumb" data-v="${i + 1}"><canvas></canvas><span>${i + 1}</span></button>`).join('')
    // 进了视口才画;画在离屏画布上、画完一次贴回,免得先刷一张白的。
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue
        io.unobserve(en.target)
        const canvas = en.target.querySelector('canvas')!
        void pdf.getPage(Number((en.target as HTMLElement).dataset.v)).then(async (page: any) => {
          const base = page.getViewport({ scale: 1 })
          const vp = page.getViewport({ scale: (128 / base.width) * 2 })
          const off = document.createElement('canvas')
          off.width = vp.width; off.height = vp.height
          await page.render({ canvasContext: off.getContext('2d')!, viewport: vp, canvas: off }).promise
          if (this.dead) return
          canvas.width = off.width; canvas.height = off.height
          canvas.getContext('2d')!.drawImage(off, 0, 0)
        }).catch(() => { /* 文档已关 */ })
      }
    }, { root: this.q('.pr-thumbs'), rootMargin: '400px' })
    wrap.querySelectorAll('.pr-thumb').forEach((b) => io.observe(b))
    this.off.push(() => io.disconnect())
    this.syncThumbs()
  }

  private syncThumbs(): void {
    if (this.q('.pr-thumbs').hidden || this.q('.pr-side').hidden) return
    for (const b of this.root.querySelectorAll<HTMLElement>('.pr-thumb')) {
      const on = Number(b.dataset.v) === this.page
      if (on && !b.classList.contains('on')) b.scrollIntoView({ block: 'nearest' })
      b.classList.toggle('on', on)
    }
  }

  // ── 引用 / 问 Tangu ──────────────────────────────────────────────────────────────
  /** 引用:原文 + 回到这一页的链接 + 评论,复制到剪贴板,到笔记里粘贴。 */
  cite(a: Pick<Annot, 'page' | 'text' | 'comment'>): void {
    const link = `[[${baseOf(this.pdfPath)}#page=${a.page + 1}|${t('note.pageLink', { n: a.page + 1 })}]]`
    const quote = (a.text ?? '').replace(/\s+/g, ' ').trim()
    void navigator.clipboard?.writeText(`${quote ? `> ${quote}\n> — ${link}\n` : `${link}\n`}${a.comment ? `\n${a.comment.trim()}\n` : ''}`)
    ctx.notify?.(t('cite.copied'), { level: 'success' })
  }

  /** 把一段原文递给 Tangu:挂成对话输入框上方的引用条,不替用户发送。
   *  先交给原生侧栏对话(和笔记的「问 Tangu」同一个面板,11-15 用户定);独立窗 / 桌面卡片里没有它,才退回本文件的临时面板。 */
  private ask(text: string, page: number): void {
    if (!text) return
    const label = `${baseOf(this.pdfPath)} · ${t('card.page', { n: page })}`
    // 库里的文件写成双链(点得回这一页,Tangu 也读得到原件);库外的只写名字和页码。
    const from = /^([a-zA-Z]:)?[\\/]/.test(this.pdfPath) ? label : `[[${this.pdfPath}#page=${page}|${label}]]`
    // 宿主按 20000 字截断:先截原文,出处那行(回到这一页的链接)不能被截掉。
    if (hasRight(this.root) && ctx.tangu?.askInChat?.(`${text.slice(0, 20_000 - from.length - 3)}\n— ${from}`)) return
    const quoted = `${text}\n\n— ${label}`
    // 右栏已经挂着本插件的对话(同一个文件夹 = 同一个引用目标)时不再开临时面板:宿主的引用位只有一个,
    // 会被藏在后台标签里的那份先接走,临时面板里就看不到引文(11-15 用户报「划线内容没被引用进去」,台架复现)。
    const docked = !!chat.owner && chat.folder === this.folder && hasRight(this.root)
    if (ctx.tangu?.mountChat && this.extension && !docked) {
      const previous = this.askSession
      if (previous?.panel.isOpen) {
        previous.enqueue(quoted)
        this.extension.open(previous.options) // reveal the same panel without losing its draft
        return
      }
      const pending = [quoted]
      let handle: HostChatMount | null = null
      const enqueue = (text: string): void => { pending.push(text); handle?.quote(text) }
      const options: Parameters<HostExtendView['open']>[0] = {
        id: 'pdf-ask', title: () => t('view.chat'), side: 'right',
        mount: (host) => {
          host.classList.add('pr-chat')
          let live = true
          const open = (withFolder: boolean): void => {
            const h = ctx.tangu!.mountChat!(host, { folder: withFolder ? this.folder || undefined : undefined, title: t('chat.title', { name: baseOf(this.pdfPath) }) })
            handle = h
            for (const text of pending) h.quote(text)
            if (withFolder && this.folder) void h.ready.then((res) => {
              if (live && handle === h && !res.ok && ctx.app.hostPath && ctx.app.hostPath(this.folder) == null) { h.dispose(); open(false) }
            })
          }
          open(true)
          return () => { live = false; handle?.dispose(); handle = null }
        },
      }
      // Queue on this exact extension before its asynchronous native mount. Closing
      // and immediately reopening cannot deliver a quote to the retiring chat.
      const panel = this.extension.open(options)
      this.askSession = { panel, enqueue, options }
    } else if (ctx.tangu?.mountChat && hasRight(this.root)) {
      openPanel('chat', this.root)
      // 对话视图是异步挂上的:等它登记好再递引文。
      const deadline = Date.now() + 4000
      const hand = (): void => {
        if (this.dead) return
        if (chat.quote && chat.folder === this.folder) chat.quote(quoted)
        else if (Date.now() < deadline) setTimeout(hand, 80)
      }
      hand()
    } else { void navigator.clipboard?.writeText(quoted); ctx.notify?.(t('ask.copied')) }
  }

  /** 切语言后重画带文案的部分。 */
  relocale(): void {
    this.renderToolbar()
    this.renderFindbar()
    this.shapeActions.closePanel()
    this.shapeActions.refresh()
    this.shapeActions.refreshPins()
    if (this.pdf) this.renderBottombar()
    if (this.sideSeg) { this.sideSeg.dispose(); this.sideSeg = null }
    if (!this.q('.pr-side').hidden) this.renderSide()
    if (this.ftoc) { this.ftoc.dispose(); this.ftoc = null; this.syncFtoc() }
    if (this.q('.pr-state').dataset.state !== 'ready') this.setState(this.q('.pr-state').dataset.state as 'loading' | 'error')
    this.closePop()
    this.repaint()
  }

  dispose(): Promise<void> {
    if (this.dead) return Promise.resolve()
    this.dead = true
    this.resetTouch()
    cancelAnimationFrame(this.selectionFrame)
    this.finishBoardKeyStep()
    this.extension?.close()
    this.closePop()
    // 页面上正打着字的文字框:先收进数据再走。
    this.commitText(document.activeElement as HTMLElement | null)
    this.ink?.dispose()
    this.ftoc?.dispose()
    this.sideSeg?.dispose()
    if (this.sideExit) clearTimeout(this.sideExit)
    for (const f of this.off) { try { f() } catch { /* 收尾不抛 */ } }
    this.mo.disconnect()
    const saved = this.doc ? release(this.doc, this.io) : this.loading
    try { this.viewer.setDocument(null); this.linkService.setDocument(null) } catch { /* 忽略 */ }
    try { void this.pdf?.destroy() } catch { /* 忽略 */ }
    this.root.remove()
    readers.delete(this)
    if (active === this) setActive([...readers].pop() ?? null)
    return saved
  }

  /** 窗口要关 / 插件要停:把还在手上的东西(正打着的字、最后一笔)收进数据。 */
  settle(text = true): void {
    if (text) this.commitText(document.activeElement as HTMLElement | null)
    this.ink?.settle()
  }

  /** 页面上的文字框失焦:内容收进数据;空的就删掉。 */
  commitText(box: HTMLElement | null): void {
    const id = box?.classList?.contains('pr-text') ? box.dataset.a : undefined
    const annot = id && this.doc?.data.annots.find(a => a.id === id)
    if (!annot || !this.doc) return
    const draft = this.draftText === id
    if (draft) this.draftText = null
    const text = (box!.innerText ?? '').replace(/\n+$/, '')
    if (!text.trim()) {
      const removed = this.removeAnnotations([annot.id])
      if (!draft && removed.length) this.recordStep({ board: false, removed })
    } else if (draft) {
      this.recordStep({ board: false, created: [annot] })
      this.doc.patch(annot.id, { text })
    } else this.editAnnotation(annot, 'text', text)
  }
}

/** 文字框的失焦要在捕获阶段听(focusout 冒泡,但我们要在重画之前拿到内容)。 */
/** onReady(有没有批注):文档和批注都读进来之后调一次。 */
export function mountReader(host: HTMLElement, pdfPath: string, onGoto?: OnGoto, io?: HostFileIO, onReady?: (hasAnnots: boolean) => void, extension?: HostExtendView): () => Promise<void> {
  const r = new Reader(host, pdfPath, io, extension)
  let ready = false
  const offReady = r.subscribe(() => { if (!ready && r.doc) { ready = true; const d = r.doc.data; onReady?.(d.annots.length > 0 || Object.values(d.ink).some((a) => a.length > 0)) } })
  const onOut = (e: FocusEvent): void => r.commitText(e.target as HTMLElement)
  r.root.addEventListener('focusout', onOut)
  const offGoto = onGoto?.((to) => r.goto(to.page, to.quote))
  return () => { offReady(); offGoto?.(); r.root.removeEventListener('focusout', onOut); return r.dispose() }
}
