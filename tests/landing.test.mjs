import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import vm from 'node:vm'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAGES = ['index.html', 'privacy-policy.html', 'terms-of-service.html']

function relativeLuminance(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map(ch => {
      const c = parseInt(ch, 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function extractCssVar(html, name) {
  const m = html.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
  return m ? m[1] : null
}

function extractInlineScript(html) {
  const m = html.match(/<script>([\s\S]*?)<\/script>/)
  assert.ok(m, 'Expected inline <script> block in index.html')
  return m[1]
}

describe('HTML structure, links, assets & security across all pages', () => {
  for (const page of PAGES) {
    it(`${page}: valid HTML5, landmarks, skip-link, canonical, a11y & safe links`, () => {
      const html = fs.readFileSync(path.join(ROOT, page), 'utf-8')
      assert.match(html, /^<!DOCTYPE html>/i)
      assert.match(html, /<html lang="en">/)
      assert.match(html, /<main id="main-content" tabindex="-1">/)
      assert.match(html, /href="#main-content" class="skip-link"/)
      assert.match(html, /<nav[^>]*aria-label="Primary"/)
      assert.match(html, /<link rel="canonical" href="https:\/\/contoura\.app\//)
      assert.match(html, /:focus-visible/)
      assert.match(html, /scroll-padding-top:\s*76px/)
      assert.match(html, /prefers-reduced-motion:\s*reduce[\s\S]*\.skip-link\s*\{\s*transition:\s*none;\s*\}/)
      assert.match(html, /@media print\s*\{[\s\S]*:root\s*\{[\s\S]*--text:\s*#111111/)
      assert.match(html, /@media\s*\(forced-colors:\s*active\)/)
      assert.doesNotMatch(html, /html\s*\{[^}]*font-size:\s*16px/)
      assert.match(html, /\.foot-links a\s*\{[^}]*min-width:\s*32px;\s*min-height:\s*32px/)

      // All target="_blank" anchors must enforce rel="noopener noreferrer"
      const blankLinks = html.match(/<a\b[^>]*target="_blank"[^>]*>/g) ?? []
      for (const tag of blankLinks) {
        assert.match(tag, /rel="[^"]*noopener[^"]*noreferrer[^"]*"/, `Missing noopener noreferrer in ${page}: ${tag}`)
      }

      // All local hrefs and internal #anchors must resolve
      const ids = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), m => m[1]))
      for (const [, href] of html.matchAll(/\bhref="([^"]+)"/g)) {
        if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:') || href.startsWith('data:')) {
          continue
        }
        if (href.startsWith('#')) {
          const targetId = href.slice(1)
          assert.ok(ids.has(targetId), `Broken anchor ${href} in ${page}`)
        } else {
          const [filePart] = href.split('#')
          assert.ok(fs.existsSync(path.join(ROOT, filePart)), `Missing local link target ${href} in ${page}`)
        }
      }

      // All <img> assets must exist and carry non-empty alt text
      for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
        const src = tag.match(/\bsrc="([^"]+)"/)?.[1]
        assert.ok(src, `<img> missing src in ${page}`)
        assert.ok(fs.existsSync(path.join(ROOT, src)), `Missing image asset ${src} in ${page}`)
        const alt = tag.match(/\balt="([^"]*)"/)?.[1]
        assert.ok(alt && alt.trim().length > 0, `<img> missing descriptive alt in ${page}: ${src}`)
      }
    })
  }
})

describe('WCAG AA color contrast compliance', () => {
  it('ensures --muted and --dim meet >= 4.5:1 on --ink, --surface and --raised', () => {
    for (const page of PAGES) {
      const html = fs.readFileSync(path.join(ROOT, page), 'utf-8')
      const ink = extractCssVar(html, '--ink')
      const muted = extractCssVar(html, '--muted')
      assert.ok(ink && muted, `Missing --ink or --muted in ${page}`)
      assert.ok(contrastRatio(muted, ink) >= 4.5, `${page}: --muted ${muted} on ${ink} < 4.5`)

      const surface = extractCssVar(html, '--surface')
      const raised = extractCssVar(html, '--raised')
      const dim = extractCssVar(html, '--dim')
      if (surface) {
        assert.ok(contrastRatio(muted, surface) >= 4.5, `${page}: --muted on --surface < 4.5`)
      }
      if (raised && dim) {
        assert.ok(contrastRatio(dim, ink) >= 4.5, `${page}: --dim on --ink < 4.5`)
        assert.ok(contrastRatio(dim, surface) >= 4.5, `${page}: --dim on --surface < 4.5`)
        assert.ok(contrastRatio(dim, raised) >= 4.5, `${page}: --dim on --raised < 4.5`)
      }
    }
  })

  it('does not hide above-the-fold hero copy behind scroll-reveal opacity:0 and keeps print readable', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8')
    assert.match(html, /<div class="hero-copy">/)
    assert.doesNotMatch(html, /<div class="hero-copy reveal">/)
    assert.match(html, /@media print[\s\S]*\.reveal\s*\{\s*opacity:\s*1\s*!important/)
    assert.match(html, /stroke='%2394938a'/)
    assert.match(html, /@media print[\s\S]*summary,[^}]*color:\s*#111/)
    assert.match(html, /@media print[\s\S]*\.form-card\s*\{\s*display:\s*none\s*!important/)
    assert.match(html, /id="name"[^>]*autocomplete="name"[^>]*maxlength="100"/)
    assert.match(html, /id="email"[^>]*autocomplete="email"[^>]*maxlength="200"/)
    assert.match(html, /<nav class="foot-links" aria-label="Footer">/)
    assert.match(html, /\.nav-link\s*\{[^}]*min-width:\s*32px;\s*min-height:\s*32px/)
    assert.match(html, /#nav\s*\{[\s\S]*position:\s*fixed/)
    assert.doesNotMatch(html, /(?:^|\n)\s*nav\s*\{[\s\S]*?position:\s*fixed/)
    assert.match(html, /id="form-success"[^>]*tabindex="-1"/)
    assert.match(html, /@media\s*\(forced-colors:\s*active\)[\s\S]*\.consent-label input\[type="checkbox"\][\s\S]*appearance:\s*auto/)
    assert.match(html, /@media\s*\(forced-colors:\s*active\)[\s\S]*\.more-ico svg\s*\{\s*stroke:\s*CanvasText;/)
    assert.match(html, /<label class="consent-label" for="consent">[\s\S]*<input type="checkbox" id="consent" name="consent" required \/>/)
    assert.match(html, /<div role="alert" aria-live="assertive" aria-atomic="true"><p id="form-error" class="form-error" hidden><\/p><\/div>/)
  })
})

describe('index.html inline script behavior (form, honeypot, errors, fallback counters)', () => {
  function mountIndexScript({ fetchImpl, gotcha = '', withIO = false }) {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8')
    const script = extractInlineScript(html)
    const listeners = {}
    const btn = { textContent: 'Request Access →', disabled: false }
    const form = {
      action: 'https://formspree.io/f/xojrdgpg',
      style: { display: '' },
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = String(v)
      },
      removeAttribute(k) {
        delete this.attrs[k]
      },
      addEventListener(type, fn) {
        listeners[type] = fn
      },
      querySelector(sel) {
        return sel === '.btn-submit' ? btn : null
      },
    }
    const success = { style: { display: 'none' }, focused: false, focus() { this.focused = true } }
    const formError = { textContent: '', hidden: true }
    const nav = { classes: new Set(), classList: { toggle(c, on) { on ? nav.classes.add(c) : nav.classes.delete(c) } } }
    const progress = { style: { width: '0%' } }
    const revealEls = [{ classList: { added: [], add(c) { this.added.push(c) } } }]
    const counters = [
      {
        dataset: { count: '30', suffix: '+' },
        rendered: '',
        replaceChildren(child) {
          this.rendered = child.textContent
        },
      },
    ]

    class MockFormData {
      constructor() {
        this._map = new Map([
          ['name', 'Janis'],
          ['email', 'janis@example.ch'],
          ['_gotcha', gotcha],
        ])
      }
      get(k) {
        return this._map.get(k) ?? ''
      }
    }

    const windowObj = {
      scrollY: 0,
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
    }
    if (withIO) {
      windowObj.IntersectionObserver = class {}
    }

    const sandbox = {
      window: windowObj,
      document: {
        documentElement: { scrollHeight: 1000, clientHeight: 500, scrollTop: 0 },
        getElementById(id) {
          return { 'onboarding-form': form, 'form-success': success, 'form-error': formError, nav, progress }[id] ?? null
        },
        querySelectorAll(sel) {
          if (sel === '.reveal') return revealEls
          if (sel === '[data-count]') return counters
          return []
        },
        createElement(tag) {
          return { tagName: tag.toUpperCase(), textContent: '' }
        },
      },
      FormData: MockFormData,
      fetch: fetchImpl,
      AbortController,
      setTimeout,
      clearTimeout,
      performance: { now: () => 0 },
      requestAnimationFrame: cb => cb(2000),
    }

    vm.runInNewContext(script, sandbox, { filename: 'index.html' })
    return { listeners, form, btn, success, formError, revealEls, counters }
  }

  it('short-circuits honeypot submissions without calling fetch and renders fallback counters without IO', async () => {
    let fetchCalls = 0
    const env = mountIndexScript({
      gotcha: 'bot-spam',
      withIO: false,
      fetchImpl: async () => {
        fetchCalls += 1
        return { ok: true }
      },
    })

    // Without IntersectionObserver, reveal elements & counters fall back immediately
    assert.deepEqual(env.revealEls[0].classList.added, ['in'])
    assert.equal(env.counters[0].rendered, '30+')

    await env.listeners.submit({ preventDefault() {} })
    assert.equal(fetchCalls, 0)
    assert.equal(env.form.style.display, 'none')
    assert.equal(env.success.style.display, 'block')
    assert.equal(env.success.focused, true)
  })

  it('handles HTTP errors, AbortError timeouts, input reset, and successful submission with double-submit guard', async () => {
    let mode = 'http-500'
    let fetchCalls = 0
    let releaseSlow = null

    const env = mountIndexScript({
      fetchImpl: async () => {
        fetchCalls += 1
        if (mode === 'http-500') return { ok: false, status: 500 }
        if (mode === 'abort') {
          const err = new Error('aborted')
          err.name = 'AbortError'
          throw err
        }
        return await new Promise(resolve => {
          releaseSlow = () => resolve({ ok: true })
        })
      },
    })

    // HTTP 500 -> shows accessible #form-error and restores button label
    await env.listeners.submit({ preventDefault() {} })
    assert.equal(env.formError.hidden, false)
    assert.match(env.formError.textContent, /Something went wrong/)
    assert.equal(env.btn.textContent, 'Request Access →')
    assert.equal(env.btn.disabled, false)

    // Typing clears #form-error and resets aria-invalid/aria-describedby on invalid fields
    const mockField = {
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v) },
      getAttribute(k) { return this.attrs[k] ?? null },
      removeAttribute(k) { delete this.attrs[k] },
    }
    env.listeners.invalid({ target: mockField })
    assert.equal(mockField.attrs['aria-invalid'], 'true')
    assert.equal(mockField.attrs['aria-describedby'], 'form-error')
    assert.equal(env.formError.hidden, false)
    assert.match(env.formError.textContent, /required fields/i)

    env.listeners.input({ target: mockField })
    assert.equal(mockField.attrs['aria-invalid'], undefined)
    assert.equal(mockField.attrs['aria-describedby'], undefined)
    assert.equal(env.formError.hidden, true)
    assert.equal(env.formError.textContent, '')

    // Select/checkbox change also clears #form-error and aria-invalid
    env.listeners.invalid({ target: mockField })
    env.listeners.change({ target: mockField })
    assert.equal(mockField.attrs['aria-invalid'], undefined)
    assert.equal(env.formError.hidden, true)

    // Timeout / AbortError -> shows timeout message
    mode = 'abort'
    await env.listeners.submit({ preventDefault() {} })
    assert.equal(env.formError.hidden, false)
    assert.match(env.formError.textContent, /timed out/)

    // Concurrent submit blocked by double-submit guard, then succeeds
    mode = 'slow-ok'
    const before = fetchCalls
    const p1 = env.listeners.submit({ preventDefault() {} })
    const p2 = env.listeners.submit({ preventDefault() {} })
    assert.equal(fetchCalls, before + 1)
    assert.equal(env.btn.disabled, true)
    assert.equal(env.form.attrs['aria-busy'], 'true')
    releaseSlow()
    await Promise.all([p1, p2])
    assert.equal(env.form.attrs['aria-busy'], undefined)
    assert.equal(env.form.style.display, 'none')
    assert.equal(env.success.style.display, 'block')
    assert.equal(env.success.focused, true)

    // Verify low-threshold reveal & counter observers + hashchange/pageshow reveal & scroll guards
    const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    assert.match(idxHtml, /threshold:\s*0\.01,\s*rootMargin:\s*'0px'/)
    assert.match(idxHtml, /threshold:\s*0\.2\s*\}/)
    assert.match(idxHtml, /addEventListener\('hashchange',\s*revealVisibleNow\)/)
    assert.match(idxHtml, /addEventListener\('pageshow',\s*revealVisibleNow\)/)
    assert.match(idxHtml, /addEventListener\('pageshow',\s*onScroll\)/)
  })
})
