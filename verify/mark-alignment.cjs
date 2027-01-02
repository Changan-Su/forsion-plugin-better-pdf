const fs = require('node:fs')
const path = require('node:path')
const { PDFDocument, PDFName, PDFNumber, StandardFonts } = require('pdf-lib')

const firstLine = 'First narrow line'
const secondLine = 'Second line has a different length'
const scaledLine = 'Text on a page with a custom unit'
const pageWidth = 612, pageHeight = 792
const lineX = 65
const fontSize = 18
const firstBaseline = 600
const secondBaseline = 582

exports.makePdf = async (file) => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const page = pdf.addPage([pageWidth, pageHeight])
  page.drawText(firstLine, { font, size: fontSize, x: lineX, y: firstBaseline })
  page.drawText(secondLine, { font, size: fontSize, x: lineX, y: secondBaseline })
  const scaled = pdf.addPage([400, 510])
  scaled.setCropBox(13, 19, 351.7, 460.3)
  scaled.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
  scaled.drawText(scaledLine, { font, size: 14, x: 65, y: 370 })
  fs.writeFileSync(file, await pdf.save())
}

const selector = (page) => `.pr-root .page[data-page-number="${page}"]`
const box = (span) => span.evaluate((el) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  const { left, top, right, bottom } = range.getBoundingClientRect()
  return { left, top, right, bottom }
})
const boxes = (marks) => marks.evaluateAll((nodes) => nodes.map((el) => {
  const { left, top, right, bottom } = el.getBoundingClientRect()
  return { left, top, right, bottom }
}))
const aligned = (actual, expected) => actual.length === expected.length && actual.every((mark, i) =>
  ['left', 'top', 'right', 'bottom'].every((edge) => Math.abs(mark[edge] - expected[i][edge]) < 2))

exports.verify = async ({ win, check, until, SHOTS, readSidecar }) => {
  const underlineSelector = '.pr-marks:not(.pr-ghosts) > .pr-ul'
  const marks = (page) => win.locator(`${selector(page)} ${underlineSelector}`)
  const text = (page, value) => win.locator(`${selector(page)} .textLayer`).getByText(value, { exact: true })
  const closePalette = () => win.keyboard.press('Escape')

  const underline = async (page, values) => {
    const spans = values.map((value) => text(page, value))
    await spans[0].waitFor()
    await spans[0].evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await win.locator('.pr-toolbar [data-v="underline"]').click()
    const expected = await Promise.all(spans.map(box))
    const start = expected[0], end = expected.at(-1)
    await win.mouse.move(start.left + 0.5, (start.top + start.bottom) / 2)
    await win.mouse.down()
    await win.mouse.move(end.right - 0.5, (end.top + end.bottom) / 2, { steps: 12 })
    const ghost = win.locator(`${selector(page)} .pr-ghosts .pr-ul`)
    await ghost.first().waitFor({ state: 'attached' })
    const preview = await boxes(ghost)
    await win.mouse.up()
    await marks(page).first().waitFor({ state: 'attached' })
    const actual = await boxes(marks(page))
    check(`Page ${page}: underline preview and committed marks align with the selected text`,
      aligned(preview, expected) && aligned(actual, expected), JSON.stringify({ expected, preview, actual }))
    await closePalette()
    await win.locator(`${selector(page)}`).screenshot({ path: path.join(SHOTS, `mark-alignment-${page}.png`) })
  }

  const fixture = await PDFDocument.create()
  const font = await fixture.embedFont(StandardFonts.Helvetica)
  // Use the PDF's glyph advances, independent of the text layer used for hit testing.
  const width = (s) => [...s].reduce((sum, char) => sum + font.widthOfTextAtSize(char, fontSize), 0)
  const word = 'length'
  const right = lineX + width(secondLine), left = right - width(word)
  const line = text(1, secondLine)
  await line.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const canvas = await win.locator(`${selector(1)} .canvasWrapper canvas`).first().boundingBox()
  const x = (pt) => canvas.x + pt * canvas.width / pageWidth
  const y = canvas.y + (1 - (secondBaseline + fontSize * 0.35) / pageHeight) * canvas.height
  await win.mouse.move(x(left + 1), y)
  await win.mouse.down()
  await win.mouse.move(x(right - 1), y, { steps: 12 })
  await win.mouse.up()
  // The SVG is replaced on the next animation frame after selectionchange.
  const hit = await until(() => win.evaluate((selector) => {
    const range = getSelection()
    const band = document.querySelector(selector)?.getBoundingClientRect()
    if (!band?.width || !range.rangeCount || Math.abs(band.width - range.getRangeAt(0).getBoundingClientRect().width) > 1) return null
    return { selected: range.toString(), browser: navigator.language, ui: document.documentElement.lang, left: band.left, right: band.right }
  }, `${selector(1)} .pr-selection path`))
  check('A PDF without /Lang in a Chinese UI on English Chromium selects the visible last word',
    hit?.browser.startsWith('en') && hit.ui.startsWith('zh') && hit.selected === word &&
    Math.abs(hit.left - x(left)) < 3 && Math.abs(hit.right - x(right)) < 3,
    JSON.stringify({ hit, expected: [x(left), x(right)] }))
  await win.screenshot({ path: path.join(SHOTS, 'mark-alignment-word.png') })
  await win.evaluate(() => getSelection().removeAllRanges())

  await underline(1, [firstLine, secondLine])
  const nextInkTop = secondBaseline + font.heightAtSize(fontSize, { descender: false })
  const stroke = await marks(1).first().evaluate((mark, { pageHeight, firstBaseline, nextInkTop }) => {
    const page = mark.closest('.page').getBoundingClientRect()
    const { top, height } = mark.getBoundingClientRect()
    const style = getComputedStyle(mark)
    const thickness = parseFloat(style.backgroundSize.split(' ')[1]) * height / parseFloat(style.height)
    const offset = parseFloat(style.backgroundPositionY) / 100
    const strokeTop = top + (height - thickness) * offset
    return {
      top: strokeTop,
      bottom: strokeTop + thickness,
      baseline: page.top + page.height * (1 - firstBaseline / pageHeight),
      nextInkTop: page.top + page.height * (1 - nextInkTop / pageHeight),
    }
  }, { pageHeight, firstBaseline, nextInkTop })
  check('The first underline is drawn in the space between the two rows',
    stroke.top >= stroke.baseline - 1 && stroke.bottom < stroke.nextInkTop, JSON.stringify(stroke))
  const pageInput = win.locator('.pr-pageinput')
  await pageInput.fill('2')
  await pageInput.press('Enter')
  await underline(2, [scaledLine])
  const saved = await until(() => readSidecar()?.annots.length === 2 && readSidecar())
  check('Saved markup preserves the page and separate rows',
    saved?.annots[0].page === 0 && saved.annots[0].quads.length === 2 && saved.annots[1].page === 1,
    JSON.stringify(saved?.annots.map((a) => [a.page, a.quads.length])))

  const zoom = win.locator('.pr-zoomsel')
  await zoom.selectOption('1')
  const span = text(2, scaledLine)
  await span.waitFor()
  await span.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  // PDF.js can reposition the page between frames during zoom. Read both boxes together.
  const { expected, actual } = await span.evaluate((el, selector) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const marks = el.closest('.page').querySelectorAll(selector)
    return {
      expected: [range.getBoundingClientRect().toJSON()],
      actual: Array.from(marks, (mark) => mark.getBoundingClientRect().toJSON()),
    }
  }, underlineSelector)
  check('Custom page unit remains aligned after changing PDF zoom',
    aligned(actual, expected), JSON.stringify({ expected, actual }))

  const startText = text(1, firstLine)
  await startText.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await win.locator('.pr-toolbar [data-v="highlight"]').click()
  const crossPagePointer = 999
  await win.evaluate(({ firstLine, scaledLine, crossPagePointer }) => {
    const container = document.querySelector('.pr-container')
    const spans = [...container.querySelectorAll('.textLayer span')]
    const start = spans.find((el) => el.textContent === firstLine).firstChild
    const end = spans.find((el) => el.textContent === scaledLine).firstChild
    container.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: crossPagePointer, button: 0 }))
    const range = document.createRange()
    range.setStart(start, 0)
    range.setEnd(end, end.length)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  }, { firstLine, scaledLine, crossPagePointer })
  const preview = win.locator('.pr-ghosts .pr-highlight')
  const committed = win.locator('.pr-marks:not(.pr-ghosts) > .pr-highlight')
  const groupState = (groups) => groups.evaluateAll((items) => items.map((group) => ({
    page: Number(group.closest('.page').dataset.pageNumber),
    blend: getComputedStyle(group).mixBlendMode,
    alpha: getComputedStyle(group).opacity,
    parts: [...group.children].map((part) => getComputedStyle(part).opacity),
  })))
  await until(async () => await preview.count() === 2)
  const previewGroups = await groupState(preview)
  await win.locator('.pr-container').evaluate((container, pointerId) =>
    container.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId, button: 0 })), crossPagePointer)
  const crossPage = await until(() => readSidecar()?.annots.length === 4 && readSidecar())
  const groups = await groupState(committed)
  const expectedGroups = [
    { page: 1, blend: 'multiply', alpha: '0.5', parts: ['1', '1'] },
    { page: 2, blend: 'multiply', alpha: '0.5', parts: ['1'] },
  ]
  check('Cross-page highlight composites each page once and saves separate quads per row',
    JSON.stringify(previewGroups) === JSON.stringify(expectedGroups) &&
    JSON.stringify(groups) === JSON.stringify(expectedGroups) &&
    crossPage?.annots.slice(2).map((a) => `${a.page}:${a.quads.length}`).join() === '0:2,1:1',
    JSON.stringify({ previewGroups, groups, saved: crossPage?.annots.map((a) => [a.page, a.quads.length]) }))
  await closePalette()
  await win.locator(selector(1)).screenshot({ path: path.join(SHOTS, 'mark-alignment-highlight.png') })
}
