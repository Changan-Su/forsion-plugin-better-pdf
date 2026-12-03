// Run against the built plugin with Playwright and a Chromium binary.
// PLAYWRIGHT_PATH=/path/to/playwright CHROMIUM_PATH=/path/to/chromium node verify/mobile-input.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { PDFDocument, StandardFonts } = require('pdf-lib')
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright')

// Keep this focused on the reader/board boundary. pdf.js, layout and input routing are real.
function host(pdf) {
  const files = new Map([['Fixture.pdf', new Uint8Array(pdf)]])
  const trace = []
  const drawerDrags = []
  // Forsion's single-column shell arms drawers from bubbling Touch Events, independently of Pointer Events.
  const shell = document.querySelector('#shell')
  let drawerStart
  shell.addEventListener('touchstart', ev => {
    const touch = ev.touches[0]
    drawerStart = null
    if (!touch || ev.touches.length !== 1) return
    const atEdge = touch.clientX < 24 || touch.clientX > window.innerWidth - 24
    for (let el = ev.target; !atEdge && el !== shell; el = el.parentElement) {
      if (getComputedStyle(el).overflowX === 'auto' && el.scrollWidth > el.clientWidth + 1) return
    }
    drawerStart = [touch.clientX, touch.clientY]
  })
  shell.addEventListener('touchmove', ev => {
    if (!drawerStart || !ev.touches.length) return
    const dx = ev.touches[0].clientX - drawerStart[0]
    const dy = ev.touches[0].clientY - drawerStart[1]
    if (Math.abs(dx) < 12) return
    if (Math.abs(dx) > Math.abs(dy)) drawerDrags.push(dx > 0 ? 'left' : 'right')
    drawerStart = null
  })
  shell.addEventListener('touchend', () => { drawerStart = null })
  shell.addEventListener('touchcancel', () => { drawerStart = null })
  let mount
  const ctx = {
    app: {
      readBytes: async name => files.get(name) ?? null,
      writeBytes: async (name, value) => files.set(name, value),
    },
    getLocale: () => 'en',
    registerFileType: def => { mount = def.mount },
    registerView() {},
    ui: {
      async boardToSvg({ elements }) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        svg.setAttribute('viewBox', '0 0 1 1')
        return { svg, x: elements[0].x, y: elements[0].y, width: 1, height: 1 }
      },
      mountBoard(el, options) {
        const surface = document.createElement('canvas')
        surface.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
        el.append(surface)
        let scene = options.scene, active
        const down = ev => {
          if (options.tool !== 'freedraw') return
          const { scrollX, scrollY, zoom } = options.viewport
          active = { id: ev.pointerId, type: ev.pointerType, x: ev.clientX / zoom - scrollX, y: ev.clientY / zoom - scrollY }
          trace.push({ kind: 'down', ...active, pressure: ev.pressure })
        }
        const move = ev => {
          if (active?.id === ev.pointerId) trace.push({ kind: 'move', id: ev.pointerId, pressure: ev.pressure })
        }
        const up = ev => {
          if (active?.id !== ev.pointerId) return
          const { x, y } = active
          active = null
          const pressure = trace.findLast(x => x.kind === 'move' && x.id === ev.pointerId)?.pressure ?? 0.5
          scene = { elements: [...scene.elements, { type: 'freedraw', id: crypto.randomUUID(), x, y,
            width: 10, height: 10, points: [[0, 0], [10, 10]], pressures: [0.2, pressure], version: 1 }] }
          options.onChange(scene)
        }
        const cancel = ev => { if (active?.id === ev.pointerId) active = null }
        surface.addEventListener('pointerdown', down)
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
        window.addEventListener('pointercancel', cancel)
        queueMicrotask(options.onReady)
        return {
          update(patch) { Object.assign(options, patch); if (patch.scene) scene = patch.scene },
          getScene: () => scene,
          undo() {}, redo() {},
          dispose() {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
            window.removeEventListener('pointercancel', cancel)
            surface.remove()
          },
        }
      },
    },
  }
  const cleanup = new Function('ctx', window.bundle)(ctx)
  const open = () => mount(document.querySelector('#host'), { filePath: 'Fixture.pdf' })
  let close = open()
  window.fixture = {
    trace,
    drawerDrags,
    saved: () => [...files].filter(([name]) => name.endsWith('.annot.json')).map(([, bytes]) => JSON.parse(new TextDecoder().decode(bytes)))[0],
    async reopen() { await close(); close = open() },
    async dispose() { await close(); cleanup() },
  }
}

async function run(browser, url, pdf) {
  const page = await browser.newPage({ viewport: { width: 640, height: 850 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(url)
    await page.evaluate(host, [...pdf])
    const first = page.locator('.page[data-page-number="1"]')
    const viewer = page.locator('.pr-container')
    const penMode = page.locator('[data-act="penmode"]')
    const tool = name => page.locator(`[data-act="tool"][data-v="${name}"]`).evaluate(el => el.click())
    const board = page.locator('.pr-board canvas')
    const ready = () => first.locator('.textLayer span').first().waitFor()
    const client = await page.context().newCDPSession(page)
    const point = (x, y, id) => ({ x, y, id })
    const touch = (type, ...touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints })
    const swipe = async (fromX, toX, y) => {
      await touch('touchStart', point(fromX, y, 0))
      await touch('touchMove', point(toX, y, 0))
      await touch('touchEnd')
    }
    const rect = () => first.boundingBox()
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const downs = () => page.evaluate(() => fixture.trace.filter(x => x.kind === 'down'))
    const drawerDrags = () => page.evaluate(() => fixture.drawerDrags)
    const saved = () => page.evaluate(() => fixture.saved())
    const pen = (type, x, y, force = 0, button = 'none', buttons = 0) =>
      client.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, force, pointerType: 'pen' })

    await ready()
    assert.equal(await penMode.getAttribute('aria-pressed'), 'false')
    await swipe(180, 420, 5)
    assert.deepEqual(await drawerDrags(), ['left'], 'the shell still receives a swipe that starts outside the PDF')
    await swipe(180, 420, 520)
    await swipe(420, 180, 520)
    assert.deepEqual(await drawerDrags(), ['left'], 'left and right swipes inside a fitted PDF never arm a shell drawer')
    const before = await rect()
    await touch('touchStart', point(180, 300, 0))
    await touch('touchStart', point(180, 300, 0), point(420, 300, 1))
    await touch('touchMove', point(80, 315, 0), point(500, 315, 1))
    await frame()
    const zoomed = await rect()
    assert.ok(zoomed.width > before.width * 1.7, 'PDF itself zoomed')
    assert.ok(Math.abs(zoomed.x + (300 - before.x) / before.width * zoomed.width - 290) < 3, 'horizontal anchor follows the midpoint')
    assert.ok(Math.abs(zoomed.y + (300 - before.y) / before.height * zoomed.height - 315) < 3, 'vertical anchor follows the midpoint')
    await touch('touchEnd', point(80, 315, 0))
    await touch('touchMove', point(500, 255, 1))
    await touch('touchEnd')
    assert.ok((await rect()).y < zoomed.y - 55, 'one-finger pan continues after a pinch')
    const beforePan = await viewer.evaluate(el => el.scrollLeft)
    await swipe(630, 505, 525)
    assert.ok(await viewer.evaluate(el => el.scrollLeft) > beforePan + 100, 'a drag near the right edge still pans the zoomed PDF')
    assert.deepEqual(await drawerDrags(), ['left'], 'a zoomed PDF drag stays local even near the shell edge')

    await tool('note')
    await touch('touchStart', point(200, 300, 0), point(400, 300, 1))
    await touch('touchMove', point(180, 290, 0), point(450, 290, 1))
    await touch('touchEnd')
    assert.equal((await saved())?.annots.length ?? 0, 0, 'pinching with Note armed creates no annotation')
    assert.equal(await page.locator('.pr-root').getAttribute('data-tool'), 'note')

    await tool('ink')
    await board.waitFor()
    await page.locator('.pr-root.pr-inking').waitFor()
    await touch('touchStart', point(160, 320, 0))
    await touch('touchStart', point(160, 320, 0), point(440, 320, 1))
    await touch('touchMove', point(130, 310, 0), point(460, 310, 1))
    await touch('touchCancel')
    assert.equal((await downs()).length, 0, 'a canceled pinch never reaches the board as a stroke')
    await swipe(300, 390, 380)
    assert.equal((await downs()).at(-1).type, 'touch', 'finger drawing still works with pen mode off')
    assert.deepEqual(await drawerDrags(), ['left'], 'a horizontal stroke does not arm a drawer')
    await page.waitForFunction(() => Object.values(fixture.saved()?.ink ?? {}).flat().length === 1)

    const inkCount = (await downs()).length
    await penMode.evaluate(el => el.click())
    const priorScroll = await viewer.evaluate(el => el.scrollTop)
    await touch('touchStart', point(260, 430, 0))
    await touch('touchMove', point(260, 350, 0))
    await touch('touchEnd')
    assert.ok(await viewer.evaluate(el => el.scrollTop) > priorScroll + 70, 'pen-only finger swipes scroll the document')
    assert.equal((await downs()).length, inkCount)

    // Reopen ink after a pinch. The stylus has no hover event before this contact.
    await touch('touchStart', point(190, 320, 0), point(410, 320, 1))
    await touch('touchMove', point(160, 315, 0), point(450, 315, 1))
    await touch('touchEnd')
    const penRect = await rect()
    const penScroll = await viewer.evaluate(el => el.scrollTop)
    await pen('mousePressed', 290, 400, 0.2, 'left', 1)
    await touch('touchStart', point(220, 450, 0))
    await touch('touchMove', point(220, 350, 0))
    await touch('touchEnd')
    await swipe(12, 145, 460)
    await pen('mouseMoved', 330, 410, 0.8, 'none', 1)
    await pen('mouseReleased', 330, 410, 0, 'left')
    await page.waitForFunction(() => Object.values(fixture.saved()?.ink ?? {}).flat().length === 2)
    assert.equal((await downs()).length, inkCount + 1, 'first pen stroke reaches the board, with no palm stroke')
    assert.equal((await downs()).at(-1).type, 'pen')
    assert.equal(await viewer.evaluate(el => el.scrollTop), penScroll, 'touch cannot pan while the pen is down')
    assert.deepEqual(await drawerDrags(), ['left'], 'a palm swipe while the pen is down does not arm a drawer')
    const last = Object.values((await saved()).ink).flat().at(-1)
    assert.ok(last.pressures[1] > 0.79, 'pressure reaches the board')
    assert.ok(Math.abs(last.x / 612 - (290 - penRect.x) / penRect.width) < 0.01, 'stored ink stays aligned to the PDF after zoom')
    assert.ok(Math.abs(last.y / 792 - (400 - penRect.y) / penRect.height) < 0.01, 'stored ink has the expected vertical position')

    await page.evaluate(() => fixture.reopen())
    await ready()
    await page.setViewportSize({ width: 900, height: 580 })
    await frame()
    assert.deepEqual(Object.values((await saved()).ink).flat().at(-1), last, 'saved ink survives reopen and orientation change')
    await page.setViewportSize({ width: 320, height: 700 })
    await frame()
    const penBounds = await penMode.boundingBox()
    assert.ok(penBounds.width >= 44 && penBounds.x + penBounds.width <= 320, 'pen mode has a reachable phone-sized target')
    await page.setViewportSize({ width: 900, height: 580 })
    await tool('ink')
    await page.locator('.pr-root.pr-inking').waitFor()
    await page.mouse.move(350, 380)
    await page.mouse.down()
    await page.mouse.move(380, 395)
    await page.mouse.up()
    await page.waitForFunction(() => Object.values(fixture.saved()?.ink ?? {}).flat().length === 3)
    assert.equal((await downs()).at(-1).type, 'mouse', 'mouse input still reaches the board when pen mode is on')
    await page.evaluate(() => fixture.dispose())
    assert.deepEqual(errors, [])
    console.log('PASS mobile input, PDF anchor, pen ownership, pressure routing and annotation persistence')
  } finally {
    await page.close()
  }
}

async function main() {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < 3; i++) pdf.addPage([612, 792]).drawText('Mobile PDF input fixture', { x: 60, y: 725, font })
  const bytes = await pdf.save()
  const bundle = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8')
  const server = http.createServer((req, res) => {
    if (req.url === '/plugin.js') {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(`window.bundle = ${JSON.stringify(bundle)}`)
    } else {
      res.setHeader('Content-Type', 'text/html')
      res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="shell"><div id="host" style="position:fixed;inset:0"></div><div style="position:fixed;inset:0 0 auto;height:12px;z-index:100"></div></div><script src="/plugin.js"></script>')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
    try { await run(browser, `http://127.0.0.1:${server.address().port}/`, bytes) } finally { await browser.close() }
  } finally {
    server.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
