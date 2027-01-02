# 更新日志

## 0.1.20 — 2027-01-02

- 修复系统和 Forsion 界面语言不同时，部分 PDF 的选区和划线越靠近行尾偏移越大的问题。已保存的批注位置保持不变，划偏的部分需要重新标注。

- Fixed a selection and markup offset that grew toward the end of a line in some PDFs when Forsion and the system used different languages. Existing annotations keep their positions. Reapply any misplaced marks to correct them.

## 0.1.19 — 2026-12-03

- 支持双指捏合缩放，保持双指中心对应的页面位置。抬起一指后可接着平移。
- 在 PDF 阅读和手写时，横滑、横向笔画和手掌触碰不会拉出 Forsion 的左右侧栏。
- 手写笔模式可提前开启，手指用于导航。缩放后立即落笔仍能对准页面。触屏工具栏加大了按钮的触控区域。

- Pinch to zoom around the midpoint between your fingers. Lift one finger to continue panning.
- Swipes and ink gestures that start in the PDF stay inside the reader, preventing the Forsion side panels from opening accidentally.
- Turn on Pen mode before writing to use your fingers for navigation. The first stroke after zooming stays aligned with the page. Touch toolbar buttons have larger tap targets.

## 0.1.18 — 2026-11-27

- 修复紧排行被合成一条下划线、下划线压到下一行，以及使用自定义页面单位的 PDF 批注错位。紧排行的同一条高亮只着色一次。
- 工具栏和色板的圆角跟随 Forsion 的界面设置。

- Fixed misaligned text markup in tightly spaced lines and PDFs with custom page units. Underlines stay close to the text, and overlapping fragments of the same highlight receive one layer of color.
- Toolbar and color palette corners follow Forsion’s appearance settings.

## 0.1.17 — 2026-11-23

- 放大 PDF 后，按住 Shift 滚动鼠标滚轮即可横向移动。手形和手写模式都支持这一操作。
- Hold Shift and scroll the mouse wheel to pan sideways in a zoomed PDF. This works in both Hand and Ink modes.

## 0.1.16 — 2026-11-23

- 高亮、下划线、删除线和页面批注的创建、删除和编辑都可撤销与重做。跨页高亮作为一次操作，重做会还原已选颜色和批注内容。
- Undo and redo now cover creating, deleting, and editing PDF annotations. A mark spanning several pages is one action, and redo restores its color and annotation content.

## 0.1.15 — 2026-11-23

- 完成高亮、下划线或删除线时，颜色面板自动出现在新批注旁。点色即可给这一笔换色，按 Esc 或继续标记可以直接收起面板。
- 三种文字标记各自记住上次选的颜色。从已有批注上改色也会更新该工具的下次颜色。已打开的 PDF 会一起更新工具颜色。

- Finishing a highlight, underline, or strikethrough opens a color palette beside the new mark. Pick a color to recolor that mark, or press Esc or keep marking to dismiss the palette.
- Each text markup tool remembers its last color. Recoloring an existing mark updates that tool's color in open PDFs and for future marks.

## 0.1.14 — 2026-11-22

- 选中矩形、椭圆、箭头或直线后，可以在图形旁改描边颜色、写 Markdown 备注，或从「⋯」调整线宽、矩形圆角和删除。多选可批量改样式，窄分栏里的操作从底部展开。
- 备注自动保存并跟随图形移动。可从页内气泡打开，也可在右侧批注栏搜索定位。导出带批注的 PDF 时，备注随副本写成 PDF 评论。
- 这一版也包含下方 0.1.13 的 PDF 位置记录修复。

- Select a rectangle, ellipse, arrow, or line to change its stroke color or add a Markdown note beside it. The More menu includes line width, rectangle corners, and deletion. Style changes support multiple selected shapes, and controls dock at the bottom in narrow panes.
- Notes save automatically and move with their shapes. Open them from the page marker or search for them in the annotations sidebar. Exported copies include shape notes as PDF comments.
- This release also includes the PDF location record fixes listed under 0.1.13 below.

## 0.1.13 — 2026-11-18

- 插件自己存的 PDF 位置记录(PDF 改名、挪动之后靠它把批注认回来)读不出来时(文件读出错、是空的、写到一半或被手改坏),改名后认回批注先停用、提示一次,这份记录也不再保存:以前会按空记录接着用,下一次保存就把原来攒的整份记录盖掉。批注本身照常保存;没存过时照旧从空记录开始。需要 2.14.2 之后的 Forsion(更早的版本读不出来时仍当没存过)。
- 两份 PDF 在位置记录读回来之前同时打开时,以前各读一份、后存的那份会把先记下的一条丢掉;现在只读一次,两条都留着。
- When the saved PDF location records (what lets annotations follow a PDF you rename or move) can't be read (a read error, an empty file, a write cut off halfway, or a hand edit that broke it), matching renamed PDFs is paused, you're told once, and the records are no longer saved. Before, the plugin carried on with empty records and the next save overwrote everything it had built up. Annotations themselves still save as usual, and with nothing saved yet it still starts from empty records. Needs Forsion newer than 2.14.2 (earlier versions still treat unreadable data as never saved).
- Two PDFs opened at once before the location records had loaded used to read them separately, and the later save dropped the other PDF's entry. They are now read once and both entries are kept.

## 0.1.12 — 2026-11-16

- 手写更跟手:写字时不再每一帧都收数据、右栏不再每笔重画小图;笔迹多的文档里每写完一笔不会再顿一下。
- 手写工具下滚动,笔迹不再落后页面一帧(需要配套的桌面更新;旧版桌面上和以前一样)。
- 缩放时笔迹换成跟着页面走的静态图,停下再换回,笔迹多时缩放不再卡;缩放刚停就落笔不会再画偏。
- Handwriting feels more responsive: the plugin no longer saves on every frame while you write or redraws sidebar thumbnails per stroke, so documents with lots of ink no longer stutter after each stroke.
- With the pen tool, ink no longer trails the page by a frame while scrolling (needs the companion desktop update; older desktops behave as before).
- While zooming, ink switches to a static image that moves with the page and swaps back when you stop, so zooming stays smooth with lots of ink, and a stroke started right after zooming lands in the right place.

## 0.1.11 — 2026-11-15

- 「问 Tangu」:配套的桌面更新起,主窗口里引文进原生侧栏对话(和笔记划线「问 Tangu」同一个面板),末尾带回到这一页的链接;独立窗口仍在 PDF 旁开面板。
- 修复:点过「批注栏」后再「问 Tangu」,面板里看不到划线内容(引文被右栏后台的插件对话接走了)。现在右栏已有插件对话时直接引在那里。
- 页面上的文字批注从 11pt 缩到 9pt,导出的 PDF 同号。
- 「问 Tangu」图标换成简单的聊天气泡。
- Ask Tangu: with the companion desktop update, the quote goes to the native side chat in the main window (the same panel notes use), with a link back to the page; detached windows still open a panel beside the PDF.
- Fixed: after opening the annotation sidebar, Ask Tangu showed no quote in its panel because the plugin's own chat in the sidebar took it. The quote now goes to that sidebar chat when it is open.
- On-page text annotations shrink from 11pt to 9pt, and exported PDFs match.
- The Ask Tangu icon is now a plain chat bubble.

## 0.1.10 — 2026-11-12

- 划线条改为高亮/下划线/删除线动作与独立颜色菜单，各工具记住自己的颜色；工具岛只显示当前色入口，批注卡复用色盘。
- 高亮、下划线、形状单击使用一次，成功后回到此前的选择/抓手；双击或工具菜单保持，触屏长按开菜单。画笔和橡皮保持连续。
- 新方框默认直角，可选圆角；旧形状不迁移，选中的已有方框可独立改边角。需要配套宿主的split-menu与roundness接口。
- Markup tools now separate the primary action from their color menu and remember color per tool. The tool island shows the current color entry; annotation cards share the palette.
- Highlight, underline, and shapes are single-use by default and return to the previous select/hand tool after a successful commit. Double-click or use the tool menu to keep them; touch users can hold for that menu. Pen and eraser remain continuous.
- New rectangles default to sharp corners, with round corners available. Existing shapes are preserved and selected rectangles can be changed independently. This requires the companion host split-menu and roundness APIs.

## 0.1.9 — 2026-11-12

- 在 Forsion 2.14.2 及更新版本中，「问 Tangu」打开 PDF 旁边的扩展面板，可以边读边问，主窗口与独立窗口都保留原 PDF 和阅读位置。旧宿主优先使用已有右栏，缺少面板接口时复制引文。
- 跨页选择时，菜单贴近第一条可见的选中文字，不再跳到页面顶部；批注不再误用整页矩形。
- 公式、斜体与上标的选区合成连续色带，减少重叠色块。翻译卡跟随原选区，切回视图后恢复锚点。
- On Forsion 2.14.2 and newer, Ask Tangu opens an extension panel beside the PDF so you can read and ask together. Main and detached windows keep the PDF and reading position. Older hosts use the existing sidebar when available, or copy the quote when no panel API is available.
- Cross-page selection menus stay beside the first visible selected line, and annotations no longer include page-sized wrapper rectangles.
- Formula, italic, and superscript selections form continuous bands without overlapping color patches. Translation cards keep their selection anchor when returning to the view.

## 0.1.8 — 2026-11-10

- 切回 Space 时，恢复 PDF 的页码、缩放和横纵滚动位置。阅读位置保存在当前设备。通过带页码的笔记链接打开的标签还需要配套的桌面更新。
- Returning to a Space restores the PDF's page, zoom, and scroll position on both axes. Reading history stays on this device. Tabs opened through page links in notes also require the companion desktop update.

## 0.1.7 — 2026-11-09

- **目录 / 缩略图改成悬浮卡**:从左上那颗按钮下面弹出来,浮在页面上,不再把页面往右挤。
  以前书签标题很长时左栏会被撑宽,窄分栏里页面只剩一条缝;现在卡片宽度固定在 232–300px,长标题最多两行,悬停看全文。
  打开、收起带 Forsion 统一的弹出动画(开了「减少动态效果」时只淡入淡出);「目录 / 缩略图」换成和视图切换同一颗分段开关。
- 卡片开着时照样能读、能划页面;再点按钮或按 **Esc** 收起。分栏较窄(< 560px)时,点了目录或缩略图跳过去后卡片自动收起。
  记得上次开着还是收着,下次打开 PDF 照旧(分栏太窄时不自动打开)。缩略图在卡里排两列。
- **没有批注的 PDF 不再自动打开右栏**:要看批注栏点右上那颗按钮;有批注的照旧自动打开。
- **很窄的分栏**(< 400px):顶上页码只留「1 / 13」,不再盖住搜索键;工具岛只留抓手、选择、高亮、下划线、手写,
  便签 / 文字 / 形状 / 橡皮收进「⋯」(手上正拿着的那件照旧露在岛上)。
- **查找框**:和侧栏搜索框一样的胶囊样子,聚焦时不再出现一圈黑框,去掉了输入框里系统自带的 ×(行尾那颗是关闭)。

## 0.1.6 — 2026-11-04

- **批注的附言按 Amadeus 笔记的写法写和看**(需要桌面 2.13.8 正式版起;2.13.8-beta.3 及更早还没有这块):
  批注卡里写附言用的就是笔记那个编辑器,`$x^2$` 这样的公式离开那一行就渲染,粗体、列表、代码都认;
  打 `[[` 会列出库里的笔记名,点双链在 PDF 旁边打开那篇笔记(⌘ / Ctrl 点击在新标签页)。
  右栏批注列表里的附言也按同样的样子显示,公式、双链照样能看能点,点链接不会顺带跳到那条批注。
- 附言存的仍是这段文字本身(Markdown 原文),导出带批注的 PDF、复制引用时带的也是它;只是打开批注卡不会改写附言。
- 更早的桌面版本上照旧是纯文本框,其余不变。

## 0.1.5 — 2026-11-04

- **工具浮在页面上**:顶上居中一座工具岛(和白板同一个位置),按钮角上印着字母键;左上是左栏开关,右上是查找 / 批注栏 / 更多,
  左下缩放、右下翻页。窄的地方(对话旁那一格、分栏)工具岛停到底下,翻页挪到顶上,缩放收起(⌘ + 滚轮照样能缩)。换工具时高亮块滑过去。
- **色点同一时间只出现在一处**:拿着高亮 / 下划线 / 便签 / 文字时,色点在工具岛下面那一排;选中一条批注,在它的卡上换;选中文字,在划线条上换。
  选择、抓手、橡皮下没有色点(原先选择工具下也有一排,点了只改「下一次高亮的颜色」,屏上什么都不变)。
- **抓手**:工具岛最左边一颗;**按住空格**随时临时换成抓手,松开回到原来的工具;**鼠标中键**拖也是拖页面。拖页面不会选中字、不会落下批注。
- **目录在左栏**:左栏分成「目录 / 缩略图」两格,缺省是目录,记得你上次看的哪格。没有书签的 PDF 也有目录:先找文档里那一页「Contents / 目录」
  (按缩进分级,印的页码换算成第几页),再没有就按标题字号推断;自动整理出来的在底下注明来源。目录打开时现算,不写进批注文件。
  点一条平滑滚过去(两屏以内),那一行闪两下;读到哪一节,哪一条亮着。左栏收着时页面左边浮一条 Forsion 共用的悬浮目录。
- 右栏不再自动开「大纲」那个标签(目录挪到了左边);已经开着的照旧能用,内容和左栏是同一份。

## 0.1.4 — 2026-11-04

- **库外的 PDF 也由本插件打开**(需要桌面 2.13.8 起,测试版 2.13.8-beta.3 已带):在系统里对 PDF 选「用 Forsion 打开」,
  不管应用原来开着还是刚启动,打开的都是带批注的这个阅读器。批注存在原文件旁的隐藏文件 `.<文件名>.pdf.annot.json` 里,PDF 本身不改;
  「导出带批注的 PDF」弹出系统的另存为。原文件所在的文件夹不能写时会提示批注保存失败。
  更早的桌面版本上照旧:库外的 PDF 走内置阅读器,库里的不受影响。
- 批注卡、「更多」菜单和按钮提示换成 Forsion 共用的浮层 / 菜单 / 提示(有这些接口的桌面版本上);查找条、缩略图和手写那一排浮板的出入场跟宿主的动效走,
  系统开了「减少动态效果」时一起收。更早的版本上保留原来的样子。

## 0.1.3 — 2026-10-14

- 选中文字后浮出的那一条换成 Forsion 共用的**划线条**(需要 2.13.3 之后的桌面版本;更早的版本照旧是本插件自己的浮条):
  本插件的颜色点(含最近挑过的和取色器)、下划线、删除线、写批注、复制、复制引用排在前面,后面是问 Tangu、**翻译**和别的插件加到划线条上的动作(⋯)。
  谁在前可以在 设置 → 外观 →「划线菜单」里换。翻译的结果在选区下面的一张卡片里(复制 / 重试 / 关闭),不写进批注。
- 「问 Tangu」照旧把原文挂进右栏的对话、带上页码。
- 条和卡浮在页面上方:滚动、缩放、换工具时条收起;翻译卡留在原处,点卡外面或按 Esc 收。

## 0.1.2 — 2026-10-14

白板的用法补齐。手写、形状、橡皮用的是宿主的白板层,那一层不带界面、工具由本插件定,所以白板自己的取色面板、工具快捷键、笔尾橡皮在这里原先都没有;这一版由插件自己补上。

- **快捷键**:`V` 选择、`H` 高亮、`U` 下划线、`N` 便签、`T` 文字、`P` / `X` 手写、`E` 橡皮、`R` `O` `A` `L` 方框 / 圆 / 箭头 / 直线;数字键按工具栏上的顺序,`0` 也是橡皮。
  `E` 是来回换:再按一次回到上一个工具(不是回到选择),和白板一样。在输入框、评论、文字批注里打字不受影响。按钮的提示上写着对应的键。
- **任意颜色**:每一排色点的最后一颗是取色器(工具栏、选区浮条、批注卡、手写那一排都有),挑过的颜色留在色点后面(最近三种,批注和手写共用,重开应用还在)。
- **笔尾橡皮**:手写笔翻过来(或按住映射成橡皮的侧键)落到页面上,这一下就是橡皮,批注和笔迹都擦,抬起来手上的工具不变;擦错了照常撤销。原先这一下会拿当前的笔照画。
- **手写笔模式下手指连点两下**:橡皮和刚才的工具来回换(手写、形状、橡皮时)。
- 手写 / 形状的那一排(笔、颜色、粗细、撤销)改成浮在页面上方的一块小面板:工具栏不再变成两行,换工具时页面不再往下跳一截。
- 修:点过工具栏上的按钮之后,键盘就没人听了(Esc、撤销、删除都没反应,要再点一下页面才恢复)。
- 修:刚画完、刚点过页面空白时(键盘焦点在白板上),`⌘/Ctrl+F` 打不开查找条、`Esc` 回不到选择工具。
- 修:批注文件里的颜色、id 不再原样拼进页面(文件是别的程序也能写的);不像样的颜色换回黄色,id 不像样的条目不读。
- 选中的批注外框、「+ 标签」不再用虚线。

## 0.1.1 — 2026-10-11

- 带页码的链接和聊天引用也由本插件打开,并落在那一页(需要 2.13.2 之后的桌面版本)。「复制引用」贴进笔记的 `[[x.pdf#page=3|第 3 页]]` 点回去,回到的是带批注的这个阅读器。
  PDF 已经开着时原地翻过去,不重新加载;带引语的引用用查找把那句话标出来(查找条开着,关掉即清,不写进文件)。
- 开在对话旁边那一格里时(聊天里点引用、Agent 把 PDF 摆上台)不再去开右栏的批注面板:原来右栏一开,那一格就被顶掉,PDF 反而看不见。工具栏上的「面板」按钮在那里也不出现。
- 查找条在窄的地方不再把关闭键挤到第二行。
- 桌面 2.13.2 及更早上:带页码的链接和聊天引用仍由内置阅读器打开,从文件树点开才归本插件;上面两条在这些版本上同样生效。

## 0.1.0 — 2026-10-10

第一版。

- 点开库里的 PDF 由本插件打开(内置的只读阅读器仍在文件树的右键菜单里)。
- 选中文字:高亮(五种颜色)、下划线、删除线、写批注、复制、复制引用(原文 + 回到这一页的链接 + 评论,到笔记里粘贴)、问 Tangu。
  高亮 / 下划线工具下,拖的时候看到的就是松手后的样子。
- 页面上放便签、文字。点一条批注可以改颜色、写评论、打标签、删除。
- 形状:方框(默认)、圆、箭头、直线,不填充;和手写一样是白板元素,拖的时候就画出来。画完工具不跳走,接着画下一个;按 Esc 或再点一次回到选择。
- 选择工具:画上去的笔迹和形状可以点选、拖动、缩放;从空白处拖一个框,框住的笔迹、形状、高亮、下划线一起选中,按删除键删掉,⌘/Ctrl+Z 撤销。
- 橡皮:笔迹、形状、高亮、下划线、便签、文字都能擦(扫过先变淡,抬起才删),擦错了点撤销。橡皮下工具栏上只有撤销、重做,没有笔和颜色那一排。
- 手写笔模式:笔一碰到页面就自动打开,之后笔用来写和画,手指只滚动页面;工具栏上有开关。
- 右栏三个标签:批注列表(可筛选,点一条跳到原处)、PDF 目录、Tangu 对话。
  标签移到新窗口后(那个窗口没有右栏)PDF 照常显示,三个面板不出现。
- 手写:用宿主白板的同一个引擎和七支笔(默认 / 细尖笔 / 钢笔 / 马克笔 / 荧光笔 / 粗到细 / 两头细),带颜色、粗细、撤销重做、橡皮;
  笔迹存的就是白板元素。「形状」「手写」「橡皮」需要 2.13.1 之后的桌面版本(要宿主的白板层接口 `ctx.ui.mountBoard`),更早的版本上这三个按钮不出现。
- 批注存在 PDF 旁边的隐藏文件 `.<文件名>.pdf.annot.json` 里,PDF 本身不改;PDF 改名或挪走后按文档指纹认回来。
- 新加 / 删除批注和每一笔手写马上写盘。两个窗口开着同一份 PDF 时各写各的不互相覆盖(写之前先读一遍,有别的窗口写过就合并)。
  读不出来的批注文件不覆盖:原样另存一份;另存不成就整份只读。没存上的改动留着,下次再试。
- 「更多 → 导出带批注的 PDF」另存一份:划线 / 便签 / 文字写成 PDF 原生注释,手写和形状画进页面。已有同名文件时往后编号,不覆盖。
- 查找、缩略图、缩放(⌘/Ctrl + 滚轮、捏合,锚在指针下面)、翻页。
- 界面缩放不是 100% 时(比如按 ⌘+ 调到 110%)划线、浮层、手写的位置都对得上。
