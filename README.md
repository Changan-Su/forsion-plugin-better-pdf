# Better PDF

Forsion 的 PDF 阅读 / 批注插件,读文献用:划线、批注、标签、便签、形状、手写。装上之后,点开库里的 PDF 就由它打开。

当前版本 **0.1.18**(更新记录见 [CHANGELOG.md](./CHANGELOG.md)),需要 Forsion 桌面端 2.13.0 或更新的版本;**手写、形状、橡皮需要 2.13.1 之后的桌面版本**,在 2.13.1 及更早的版本上这三个按钮不出现,其余功能照常。

- **批注不改 PDF**。每份 PDF 的批注存在它旁边的隐藏文件 `.<文件名>.pdf.annot.json` 里(坐标是 PDF 自己的坐标,换设备、换缩放都对得上)。
  需要给别人看时用「更多 → 导出带批注的 PDF」另存一份。
- **手写和形状是白板的元素**。笔迹、方框、圆、箭头、直线都是宿主白板的元素,用的是宿主的白板层接口 `ctx.ui.mountBoard`;
  「选择」工具下点选、拖动、缩放、框选它们,走的是白板引擎自己的那一套。这个接口在 2.13.1 之后的桌面版本里才有。
- **在图形旁改色和写备注**。选中矩形、椭圆、箭头或直线后，在图形旁改描边、调整线宽或写备注。备注跟随图形，可以从页内气泡或右侧批注列表打开和查找。
- **白板的用法也在**。快捷键照白板的来:`V` 选择、`P` / `X` 手写、`E` 橡皮(再按一次回到上一个工具)、`R` `O` `A` `L` 四种形状、`T` 文字,另有 `H` 高亮、`U` 下划线、`N` 便签,数字键按工具栏顺序;
  每一排色点的最后一颗是取色器,什么颜色都行,挑过的留在后面;手写笔翻过来就是橡皮,手写笔模式下手指连点两下在橡皮和刚才的工具之间来回换。
  这几样白板层的接口本身不带(那一层没有界面、工具由调用方定),是本插件自己接的。
- **选中文字浮出的是 Forsion 共用的划线条**(2.13.3 之后的桌面版本):本插件的颜色、下划线、删除线、写批注、复制、复制引用排在前面,
  后面是问 Tangu、翻译(结果在选区下面的卡片里)和其他插件加的动作(⋯),和聊天、笔记里是同一条。用的是宿主的 `ctx.ui.mountSelectionBar`;
  2.13.3 及更早的版本上仍是本插件自己的浮条,按钮一样,只是没有翻译和 ⋯。
- **批注卡、图形菜单和右栏批注列表**都能「复制批注」或「问 Tangu」。内容包括已有的引文、备注、标签和页码；「问 Tangu」放进对话草稿。
- **引用是复制**。「复制引用」把原文、回到这一页的链接(`[[x.pdf#page=3|第 3 页]]`)和评论放进剪贴板,到笔记里自己粘贴;插件不替你建笔记。
- **工具浮在页面上**:顶上居中的工具岛(抓手 / 选择 / 高亮、下划线、便签、文字 / 形状、手写、橡皮),拿着什么工具,「下一笔」的颜色、笔、粗细就在岛下面那一排;
  按住空格或用鼠标中键随时拖页面。窄处工具岛停到底下。
- **目录在左栏**(和缩略图分两格):有书签用书签,没有就读文档里的「Contents / 目录」页,再没有按标题字号推断;左栏收着时页面左边有一条悬浮目录。
- **右栏**:批注列表、Tangu 对话,跟着你最近操作的那份 PDF 走。
- **装好是空的**:不带示例 PDF,不带演示批注。

**凡是「打开这份 PDF」都归本插件**(2.13.2 之后的桌面版本):文件树、最近使用、笔记里的 `[[x.pdf]]`,带页码的 `[[x.pdf#page=3]]`(「复制引用」贴出来的就是这种,点回去落在那一页),以及聊天里的引用(落在那一页;带引语的会用查找把那句话标出来,查找条开着,关掉即清)。
仍由内置阅读器处理的只有两样:笔记里的 `![[x.pdf]]` 嵌入,和文件树右键的「用内置阅读器打开」。库外的 PDF(聊天里按绝对路径引用的)插件读不到,也走内置阅读器;从系统「用 Forsion 打开」的库外 PDF 例外(桌面 2.13.8 起,见下文「外部 PDF 与宿主动效」)。

**桌面 2.13.2 及更早**:只有从左侧文件树(和最近使用)点开才归本插件;笔记里的 PDF 链接、带页码的链接、聊天引用进的是内置阅读器 —— 那几个版本没有把这些入口交给「默认打开方式」。在这些版本上请从文件树点那份 PDF。

切回 Space 时会恢复每份 PDF 的页码、缩放和横纵阅读位置。阅读位置只保存在当前设备。通过带页码的笔记链接打开的标签还需要配套的桌面更新。
When you return to a Space, Better PDF restores each file's page, zoom, and horizontal and vertical reading position. This history stays on the device. Tabs opened through page links in notes also require the companion desktop update.

## 开发

```bash
npm install
node build.mjs     # src → main.js(单文件;pdf.js 和它的 worker 都打在里面)
node check.mjs     # 自检:装载闸、main.js 与 src 同步、文案成对、批注存取的保命路径
```

改了 `src/` 必须重跑 `node build.mjs` 并提交 `main.js`(市场按 zip 安装,不构建)。

真应用里的冒烟(隔离的 home,不碰开发实例和真实的库;在 Forsion 仓根跑,桌面端先 `npm run build`):

```bash
node .claude/hooks/devlock.cjs run --vehicle=e2e --what="PDF 阅读器插件冒烟" --eta=4 -- node Forsion-Instrumentality-Project/forsion-plugin-pdf-reader/verify/smoke.cjs
```

它用真鼠标走一遍:点开 → 选字高亮 → 评论 / 标签 / 换色 → 复制引用 → 问 Tangu → 目录 / 查找 / 缩略图 → 下划线(拖着就看得到)→ 便签 →
形状 → 点选拖动 / 框选 / 删除 / 撤销 → 缩放后对位 → 手写(翻页、放大后再画、撤销重做、橡皮)→ 橡皮擦划线再撤销 →
手写笔模式(笔和手指是用调试协议合成的事件)→ 导出 → 关掉重开。截图在 `.shots/`。`UI_ZOOM=1.1` 在界面缩放 110% 下跑同一遍。

阅读位置回归 / Reading position regression: run `npm run check:reading-position` under the Forsion devlock with `GENESIS_DESKTOP` set to a built desktop checkout. It checks Space switches for PDFs opened from the file tree and page links.

## 源码

| 文件 | 管什么 |
|---|---|
| `src/index.ts` | 入口:接管 `.pdf`、注册右栏三个视图 |
| `src/reader.ts` | 一份打开着的 PDF:工具栏、页面上的批注层、选中浮条、批注卡、查找、缩略图 |
| `src/panel.ts` | 右栏:批注列表 / 目录 / 对话 |
| `src/outline.ts` | 目录:书签 → 文档里的目录页 → 按字号推断(打开时现算,只记在内存里) |
| `src/store.ts` | 批注的存取(旁挂文件) |
| `src/ink.ts` | 手写与形状:白板层 + 每页的静态笔迹;选择工具下指针归白板层还是归页面 |
| `src/export.ts` | 导出带批注的 PDF |
| `src/geom.ts` | 选区、点击 ↔ PDF 坐标;点没点中一个白板元素 |
| `src/pdf.ts` | pdf.js 的装载(样式关进作用域、worker 走 Blob 地址) |

## 已知的边界

- PDF 被别的程序改写后不会自动重载,关掉重开。
- **「问 Tangu」**：配套的桌面更新起，主窗口里把引文交给原生侧栏对话（和笔记划线「问 Tangu」同一个面板），末尾带回到这一页的链接；独立窗口在原 PDF 旁边打开扩展面板（Forsion 2.14.2 起）。更早的桌面上，右栏已有插件自己的对话就引在那里，否则开扩展面板，都没有时复制引文。
- 聊天引用带的引语用查找去标:模型抄的引语和 PDF 里的字对不上(断行、连字符)时找不到,查找条会写「没有找到」,页面仍停在引用的那一页。
- 便签 / 文字放下后不能拖动,删掉重放;高亮、下划线跟着文字走,只能选中和删除。能拖、能缩放的是画上去的东西(笔迹、形状)。
- 选择工具下「这一下归谁」是按指针底下的东西定的:画上去的东西和离字远的空白归白板(点选、拖动、框选),字和紧挨着字的空白归页面(选字)。
  所以框选要从页边、段落之间这类空白处起拖;压在字上的笔迹,点它的线条本身才选得中。
- 选择工具下可以用手指轻点图形。自由手写笔迹的点选仍依赖悬停。
- 撤销按「一次手势」记:擦掉 / 删掉的批注和白板那边的一步各是各的账,混着撤销时先后可能差一步,不会丢东西。
- 手写笔模式下手指滚动页面没有惯性,也不能双指缩放;关掉这个模式后,笔再碰一下页面它会自己再打开。真的手写笔没试过(冒烟里的笔和手指是合成事件)。
- 笔尾橡皮认的是指针事件里的 5 号键(笔翻过来、或驱动里把侧键设成「橡皮」时系统报的就是它)。侧键设成别的(右键、中键)不算;设成按一个键盘键的(比如 `E`)走快捷键那条路。
  笔尾擦掉的笔迹撤销回来时按原来的上下层次放回;它不经白板引擎自己的撤销栈,所以「撤销了一笔 → 用笔尾擦了别的 → 重做」不会把那一笔翻回来。
- 快捷键要键盘焦点在阅读器里才管用(点一下页面或工具栏即可);刚从文件树点开、还没碰过页面时,按键是给文件树的。
- 取色器是系统 / 浏览器自带的那个,样子随系统。划线条上那颗彩虹点打开的也是它(条上放不下取色器,点它是替页面里一个看不见的取色器按一下)。
- 划线条按可见的选中文字定位；翻译卡保持与原选区的关联，所属视图暂时隐藏时一起隐藏，切回来后恢复锚点。点卡外面或按 Esc 收起。翻译使用宿主的「翻译」模型。
- 关掉手写笔模式要把白板层重挂一次,笔迹这边的撤销历史随之清空(删掉的批注照样能撤销回来)。
- 选择工具下,手指落在白板层上时不交给引擎:拖是滚动页面,轻点会穿到页面上(点链接、点批注)。
- 旧版本存下的「区域」框照样显示(不再填色),但新画的框是白板元素;旧的不会自动转过去。
- 批注文件不监听外部改动:另一个窗口、另一台设备写的批注,要等这边下一次保存(保存前会读一遍,把那边的并进来)或重开才看得到。
- 退出应用时宿主不等界面收尾。新加 / 删除批注、每一笔手写都是马上写盘;正在打的评论、标签最多有 0.4 秒没存(切到别的窗口时会立刻存)。
- 两个窗口开着同一份 PDF、一边刚改完 0.4 秒内就关窗:关窗那一写来不及合并,会盖掉另一边还没并进来的改动。
- 导出的文字批注没有写外观流,个别阅读器里中文会显示成方块;划线、便签、形状、手写不受影响。
- 页面单位不是 1 的 PDF(`/UserUnit`,极少见的超大幅面)上,手写的位置会按比例偏。
- 没随包带 cMap / 标准字体(和内置阅读器一样),极少数老式中日韩 PDF 的字会缺。

## 第三方

`main.js` 里打包了下面这些库(构建时去掉了注释里的许可声明,全文见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)):

- [pdf.js](https://github.com/mozilla/pdf.js)(`pdfjs-dist` 5.7.284)— Apache-2.0,© Mozilla Foundation
- [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1 — MIT,© 2019 Andrew Dillon;以及它依赖的 `@pdf-lib/standard-fonts`、`@pdf-lib/upng`(MIT)、`pako`(MIT 与 Zlib)、`tslib`(0BSD)

本插件自己的代码按 [Apache-2.0](./LICENSE) 发布。

---

## English

**Better PDF** is a PDF reader and annotator for Forsion, built for working through papers. Select text to highlight (five preset colors plus any custom color), underline, strike through, comment and tag; place sticky notes and text on the page; draw boxes, ellipses, arrows and lines; write by hand with the seven pens of the whiteboard. Tools float over the page in an island at the top (it docks at the bottom in narrow panes); hold Space or drag with the middle button to pan. The left sidebar holds the contents (from bookmarks, the document's own contents page, or heading sizes) and thumbnails; the annotation list and a Tangu chat sit in the right sidebar.

- **The PDF is never modified.** Annotations live in a hidden file next to it (`.<name>.pdf.annot.json`, in the PDF's own coordinates). "More → Export annotated PDF" saves a separate copy with native PDF annotations.
- **Handwriting and shapes are whiteboard elements**, so in the select tool they can be picked, moved, resized and box-selected, and the eraser removes anything (with undo). These need a desktop version newer than 2.13.1; on 2.13.1 and earlier the three buttons do not appear and everything else works.
- **Whiteboard habits carry over.** Tool keys follow the whiteboard: `V` select, `P` / `X` draw, `E` eraser (press again to return to the previous tool), `R` `O` `A` `L` shapes, `T` text, plus `H` highlight, `U` underline, `N` note; digits follow the toolbar order. The last dot in every color row is a color picker, and recently picked colors stay next to it. Flip the stylus to erase; in pen mode a double tap with a finger toggles the eraser.
- **Selecting text brings up Forsion's shared selection bar** (desktop versions newer than 2.13.3): the plugin's colors, underline, strikethrough, comment, copy and copy-quote come first, followed by Ask Tangu, Translate (the result shows in a card under the selection) and actions other plugins add (⋯), the same bar as in chat and notes. On 2.13.3 and earlier the plugin keeps its own popup with the same buttons, minus Translate and ⋯.
- **Annotation cards, shape menus, and the annotation list** offer Copy annotation and Ask Tangu. They include the available quote, comment, tags and page reference. Ask Tangu adds the annotation to the chat draft.
- **Quoting is copying.** "Copy quote" puts the text, a link back to the page and your comment on the clipboard.
- **It ships empty**: no sample PDF, no demo annotations.

On desktop versions newer than 2.13.2, every way of opening a PDF goes to this plugin: the file tree, recent items, `[[x.pdf]]` note links, page links such as `[[x.pdf#page=3]]` (what "Copy citation" produces; clicking one lands on that page) and chat citations (a quoted passage is marked through the find bar). Only `![[x.pdf]]` embeds, the explicit "Open with the built-in reader" entry and PDFs outside the vault stay with the built-in reader (on desktop 2.13.8 and later, a PDF outside the vault opened from the operating system with "Open with Forsion" does come to this plugin; its annotations are saved in a hidden file next to it). On desktop 2.13.2 and earlier, note links and chat citations still open the built-in reader; open the PDF from the file tree instead.

Requires desktop Forsion 2.13.0 or newer. Desktop only. With the companion desktop update, Ask Tangu hands the quote to the native side chat in the main window (the same panel notes use), with a link back to the page; detached windows open a panel beside the PDF (Forsion 2.14.2 or newer). Older desktops quote into the plugin's own sidebar chat when it is open, otherwise open the panel, or copy the quote.

## 外部 PDF 与宿主动效（0.1.4 起，需要桌面 2.13.8 起）

桌面 2.13.8 起（测试版 2.13.8-beta.3 已带），系统「用 Forsion 打开」的库外 PDF 也按默认打开器交给 Better PDF。批注保存到原文件旁的隐藏 `.annot.json`，源文件保持只读；导出经系统另存为保存副本。源目录只读时会报告保存失败。旧宿主继续用原来的库内阅读方式。

批注卡、更多菜单和工具提示优先使用 `ctx.ui.popover` / `contextMenu` / `attachTooltip`；查找、缩略图和首次出现的画笔浮板消费共享 `data-motion`。旧宿主保留原有控件。动效时长、曲线和减少动态效果遵循宿主。

新增回归：先构建配套桌面，再在 devlock 的 e2e 锁下运行 `GENESIS_DESKTOP=<桌面目录> node verify/external-motion.cjs`。覆盖冷启动 / 运行中的系统打开事件、库外批注、立即关闭前的保存、重开、导出、宿主浮层与减少动态效果。`node check.mjs` 另覆盖外部文件多标签共享句柄与最终保存。

跨页选区 / 公式色带 / 临时提问面板回归：`GENESIS_DESKTOP=<built desktop> npm run check:selection`；`UI_ZOOM=1.1` 验证界面缩放。

划线对齐 / Text markup alignment: `GENESIS_DESKTOP=<built desktop> UI_ZOOM=1.1 npm run check:mark-alignment` checks closely spaced rows, cropped pages with custom PDF units, cross-page highlights, and alignment after zoom.


## 0.1.10 交互修订 / Interaction revision 0.1.10

- 高亮、下划线、形状：单击使用一次，成功后返回此前的选择/抓手；双击保持，或点锁按钮菜单选择「保持工具」。触屏长按工具打开同一菜单。Esc返回此前选择/抓手。画笔和橡皮仍连续使用。
- 划线条主体用该工具上次颜色，箭头打开颜色菜单；颜色按工具记住。方框边角设置仅影响新形状；选择已有方框后可单独修改，加载旧文件不重写边角。
- Highlight, underline, and shapes run once and return to the previous select/hand tool after a successful mark. Double-click to keep a tool, or use the lock menu; touch users can hold the tool for the same menu. Escape returns to the previous navigation tool. Pen and eraser stay continuous.
- The primary markup action uses that tool's last color; its arrow opens the color menu. Corner settings affect new shapes; select an existing rectangle to change its corners separately. Loading an old file never normalizes its corners.

回归 / Verification: `npm run verify`；构建配套宿主后，以 `GENESIS_DESKTOP=<host>/desktop npm run check:interactions` 跑隔离真实Electron新交互专项。它创建演示PDF/临时智库，不读取生产数据，覆盖保存重开及另存导出。既有 `verify/smoke.cjs` 是历史全流程载具，其中常驻色点/形状连续使用断言对应旧交互；本轮新交互以独立专项为准，未将旧断言假装通过。
