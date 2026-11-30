// 界面文案:每条成对给 [中文, English]。渲染时现取语言,切语言后重画即可(见 index.ts 的 subscribeLocale)。
const M: Record<string, [string, string]> = {
  'tool.discreteHint': ['单击使用一次，双击保持；长按打开工具菜单', 'Click to use once; double-click to keep; hold for tool menu'],
  'tool.once': ['使用一次', 'Use once'],
  'tool.kept': ['保持工具', 'Keep tool'],
  'shape.actions': ['图形操作', 'Shape actions'],
  'shape.strokeColor': ['描边颜色', 'Stroke color'],
  'shape.addNote': ['添加备注', 'Add note'],
  'shape.editNote': ['编辑备注', 'Edit note'],
  'shape.delete': ['删除图形', 'Delete shapes'],
  'shape.close': ['关闭', 'Close'],
  'shape.sharp': ['直角', 'Sharp corners'],
  'shape.round': ['圆角', 'Round corners'],
  'view.annots': ['批注', 'Annotations'],
  'view.outline': ['大纲', 'Outline'],
  'view.chat': ['Tangu', 'Tangu'],

  'tool.side': ['目录与缩略图', 'Contents and thumbnails'],
  'side.toc': ['目录', 'Contents'],
  'side.thumbs': ['缩略图', 'Thumbnails'],
  'tool.hand': ['抓手(按住空格临时切换)', 'Hand (hold Space)'],
  'tool.select': ['选择', 'Select'],
  'tool.highlight': ['高亮', 'Highlight'],
  'tool.underline': ['下划线', 'Underline'],
  'tool.strike': ['删除线', 'Strikethrough'],
  'tool.note': ['便签', 'Note'],
  'tool.text': ['文字', 'Text'],
  'tool.shape': ['形状', 'Shape'],
  'tool.ink': ['手写', 'Draw'],
  'tool.eraser': ['橡皮', 'Eraser'],
  'tool.find': ['在文档中查找', 'Find in document'],
  'tool.panel': ['批注栏', 'Annotation panel'],
  'tool.more': ['更多', 'More'],
  'tool.moreTools': ['更多工具', 'More tools'],
  'tool.sideClose': ['收起目录(Esc)', 'Hide contents (Esc)'],
  'tool.undo': ['撤销', 'Undo'],
  'tool.redo': ['重做', 'Redo'],
  'tool.color': ['颜色', 'Colour'],
  'tool.customColor': ['自定义颜色', 'Custom colour'],
  'tool.width': ['粗细', 'Width'],
  'tool.penMode': ['手写笔模式:笔用来写和画,手指只滚动页面', 'Pen mode: the pen writes and draws, fingers only scroll'],

  'shape.rectangle': ['方框', 'Rectangle'],
  'shape.ellipse': ['圆', 'Ellipse'],
  'shape.arrow': ['箭头', 'Arrow'],
  'shape.line': ['直线', 'Line'],

  'pen.default': ['默认', 'Default'],
  'pen.finetip': ['细尖笔', 'Fine tip'],
  'pen.fountain': ['钢笔', 'Fountain pen'],
  'pen.marker': ['马克笔', 'Marker'],
  'pen.highlighter': ['荧光笔', 'Highlighter'],
  'pen.thick-thin': ['粗到细', 'Thick to thin'],
  'pen.thin-thick-thin': ['两头细', 'Thin–thick–thin'],

  'find.placeholder': ['查找…', 'Find…'],
  'find.prev': ['上一处', 'Previous match'],
  'find.next': ['下一处', 'Next match'],
  'find.close': ['关闭查找', 'Close find'],
  'find.none': ['没有找到', 'No matches'],

  'sel.comment': ['写批注', 'Add a comment'],
  'sel.copy': ['复制', 'Copy'],
  'sel.cite': ['复制引用', 'Copy quote'],
  'annotation.copy': ['复制批注', 'Copy annotation'],
  'sel.ask': ['问 Tangu', 'Ask Tangu'],

  'card.placeholder': ['写点什么…', 'Write a comment…'],
  'card.addTag': ['+ 标签', '+ Tag'],
  'card.tagPlaceholder': ['标签,回车确认', 'Tag, press Enter'],
  'card.delete': ['删除', 'Delete'],
  'card.removeTag': ['移除标签', 'Remove tag'],
  'card.page': ['第 {n} 页', 'Page {n}'],
  'card.today': ['今天 {t}', 'Today {t}'],

  'kind.highlight': ['高亮', 'Highlight'],
  'kind.underline': ['下划线', 'Underline'],
  'kind.strike': ['删除线', 'Strikethrough'],
  'kind.note': ['便签', 'Note'],
  'kind.text': ['文字', 'Text'],
  'kind.area': ['区域', 'Area'],
  'kind.ink': ['手写', 'Drawing'],

  'list.count': ['{n} 条批注', '{n} annotations'],
  'list.filter': ['筛选批注…', 'Filter annotations…'],
  'list.empty': ['还没有批注。在 PDF 里选中文字,或用上方的工具开始。', 'No annotations yet. Select text in the PDF, or pick a tool above.'],
  'list.noMatch': ['没有符合的批注', 'No matching annotations'],
  'list.noPdf': ['打开一份 PDF 后,它的批注会列在这里。', 'Open a PDF and its annotations are listed here.'],
  'outline.empty': ['这份 PDF 里没找到目录', 'No contents found in this PDF'],
  'outline.noPdf': ['打开一份 PDF 后,它的目录会列在这里。', 'Open a PDF and its outline is listed here.'],
  'outline.untitled': ['(无标题)', '(untitled)'],
  'outline.building': ['正在整理目录…', 'Building contents…'],
  'outline.fromContents': ['按第 {n} 页的目录整理', 'Built from the contents on page {n}'],
  'outline.fromFonts': ['按标题字号推断,可能不全', 'Guessed from heading sizes; may be incomplete'],
  'chat.unavailable': ['这个版本的应用还不能把对话放进面板。', 'This version of the app cannot dock a conversation here.'],
  'chat.noPdf': ['打开一份 PDF 后,可以在这里就它提问。', 'Open a PDF to ask about it here.'],
  'chat.title': ['读 {name}', 'Reading {name}'],

  'more.export': ['导出带批注的 PDF', 'Export PDF with annotations'],
  'more.copyLink': ['复制本页链接', 'Copy link to this page'],

  'zoom.fitWidth': ['适合宽度', 'Fit width'],
  'zoom.fitPage': ['适合页面', 'Fit page'],
  'zoom.out': ['缩小', 'Zoom out'],
  'zoom.in': ['放大', 'Zoom in'],
  'zoom.title': ['缩放', 'Zoom'],
  'page.prev': ['上一页', 'Previous page'],
  'page.next': ['下一页', 'Next page'],
  'page.input': ['页码,回车跳转', 'Page number, press Enter to jump'],

  'state.loading': ['加载中…', 'Loading…'],
  'state.error': ['无法打开这份 PDF', 'Could not open this PDF'],
  'state.retry': ['重试', 'Retry'],

  'cite.copied': ['引用已复制', 'Quote copied'],
  'note.pageLink': ['第 {n} 页', 'p. {n}'],
  'ask.copied': ['已复制,粘贴到对话里即可', 'Copied — paste it into a conversation'],
  'copy.done': ['已复制', 'Copied'],
  'save.failed': ['批注没能保存', 'Annotations could not be saved'],
  'save.broken': ['旧的批注文件读不出来,已另存为 {name},这次从空白开始。', 'The old annotation file could not be read. It was kept as {name}; starting from blank.'],
  'save.brokenStuck': ['批注文件读不出来,也没能另存一份。为了不动原件,这次打开只读,新批注不会保存。', 'The annotation file could not be read or backed up. To leave it untouched, this session is read-only and new annotations are not saved.'],
  'save.newer': ['这份批注是更新版本的插件写的,为免损坏,这里只读。', 'These annotations were written by a newer version of the plugin and are read-only here.'],
  'seen.unreadable': ['读不出已保存的 PDF 位置记录,改名或挪动后认回批注先停用,这份记录也不会更新,原来的记录没有动。批注照常保存;只是改过名或挪过位置的 PDF 这次看不到以前的批注,在它上面新加的批注会另存一份,以前的批注仍在 PDF 原来位置旁的批注文件里,不会被删掉。', 'Your saved PDF location records could not be read. Matching annotations to renamed or moved PDFs is paused and the records won\'t be updated, so the originals are left as they were. Annotations still save as usual, but a PDF you renamed or moved won\'t show its earlier annotations for now. New annotations on it are saved separately, and the earlier ones stay in the annotation file next to the PDF\'s old location. Nothing is deleted.'],
  'export.done': ['已导出到 {name}', 'Exported to {name}'],
  'export.failed': ['导出失败', 'Export failed'],
  'export.name': ['{name}(带批注)', '{name} (annotated)'],
}

export const locale = (): 'zh' | 'en' => ctx.getLocale?.() ?? 'zh'

export function t(key: string, vars?: Record<string, string | number>): string {
  const m = M[key]
  let s = m ? m[locale() === 'en' ? 1 : 0] : key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

/** check.mjs 用:每条都要有两种语言,英文里不许夹汉字,占位符两边一致。 */
export const MESSAGES = M
