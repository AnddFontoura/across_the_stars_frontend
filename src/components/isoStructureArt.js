/**
 * Procedural isometric art for base structures.
 *
 * Each structure is drawn from simple iso primitives (prisms, cylinders,
 * domes, pyramids, glow lights) fitted to its real footprint, so it lines up
 * with the grid whatever its width/height. The output is a flat list of SVG
 * shapes ({ tag, attrs }) in painter's order (back to front), rendered by
 * IsometricGrid with <component :is="shape.tag" v-bind="shape.attrs" />.
 *
 * Pure JS (no Vue) so it can be previewed/tested outside the app.
 */

const SQRT2 = Math.SQRT2

const r2 = (n) => Math.round(n * 100) / 100

function hexToRgb(hex) {
  const m = /^rgba?\(([^)]+)\)/.exec(hex)
  if (m) return m[1].split(',').slice(0, 3).map((n) => parseFloat(n))
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
}

function rgb([r, g, b]) {
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`
}

/** Darken (amount > 0) or lighten (amount < 0) a hex color. */
export function tone(hex, amount) {
  const c = hexToRgb(hex)
  if (amount >= 0) return rgb(c.map((v) => v * (1 - amount)))
  const a = -amount
  return rgb(c.map((v) => v + (255 - v) * a))
}

// Shared palette for the futuristic look.
const METAL = '#4a5568'
const METAL_DARK = '#2b3445'
const STEEL = '#8a96a8'
const GLASS = '#7fe7ff'
const EDGE = 'rgba(5,10,20,0.55)'

/**
 * @param {(gx:number, gy:number) => {x:number, y:number}} iso grid -> screen
 * @param {number} tileW screen px per grid unit (horizontal)
 * @param {number} tileH screen px per grid unit (vertical)
 */
export function createStructureArt(iso, tileW, tileH) {
  const ZS = tileH * 1.6 // screen px per unit of height

  const P = (gx, gy, z = 0) => {
    const p = iso(gx, gy)
    return [p.x, p.y - z * ZS]
  }
  const pts = (arr) => arr.map(([x, y]) => `${r2(x)},${r2(y)}`).join(' ')

  // ---- primitives -------------------------------------------------------
  function poly(points, fill, extra = {}) {
    return {
      tag: 'polygon',
      attrs: { points: pts(points), fill, stroke: EDGE, 'stroke-width': 0.4, 'stroke-linejoin': 'round', ...extra },
    }
  }

  function line(a, b, stroke, width = 0.8, extra = {}) {
    return {
      tag: 'line',
      attrs: { x1: r2(a[0]), y1: r2(a[1]), x2: r2(b[0]), y2: r2(b[1]), stroke, 'stroke-width': width, 'stroke-linecap': 'round', ...extra },
    }
  }

  /** Emissive light: soft halo + bright core. */
  function light(p, color, size = 1.6) {
    return [
      { tag: 'circle', attrs: { cx: r2(p[0]), cy: r2(p[1]), r: r2(size * 2.6), fill: color, opacity: 0.22 } },
      { tag: 'circle', attrs: { cx: r2(p[0]), cy: r2(p[1]), r: r2(size), fill: '#ffffff', stroke: color, 'stroke-width': size * 0.6 } },
    ]
  }

  /** Box from (x0,y0) to (x1,y1) in grid units, from height z0 to z1. */
  function prism(x0, y0, x1, y1, z0, z1, color, { top = -0.08, inset = 0 } = {}) {
    // inset > 0 tapers the top (frustum); fraction of the half-size.
    const ix = ((x1 - x0) / 2) * inset
    const iy = ((y1 - y0) / 2) * inset
    const T = (gx, gy) => P(gx, gy, z1)
    return [
      // right face (x = x1)
      poly([P(x1, y0, z0), P(x1, y1, z0), T(x1 - ix, y1 - iy), T(x1 - ix, y0 + iy)], tone(color, 0.22)),
      // left face (y = y1)
      poly([P(x0, y1, z0), P(x1, y1, z0), T(x1 - ix, y1 - iy), T(x0 + ix, y1 - iy)], tone(color, 0.42)),
      // top
      poly([T(x0 + ix, y0 + iy), T(x1 - ix, y0 + iy), T(x1 - ix, y1 - iy), T(x0 + ix, y1 - iy)], tone(color, top)),
    ]
  }

  /** Glowing band on the left (y = y1) face of a box. */
  function stripeY(x0, x1, y, z0, z1, color, opacity = 0.95) {
    return poly([P(x0, y, z0), P(x1, y, z0), P(x1, y, z1), P(x0, y, z1)], color, { stroke: 'none', opacity })
  }

  /** Glowing band on the right (x = x1) face of a box. */
  function stripeX(x, y0, y1, z0, z1, color, opacity = 0.95) {
    return poly([P(x, y0, z0), P(x, y1, z0), P(x, y1, z1), P(x, y0, z1)], color, { stroke: 'none', opacity })
  }

  /** Row of window dots along the left face. */
  function windowsY(x0, x1, y, z0, z1, n, color) {
    const out = []
    const step = (x1 - x0) / n
    for (let i = 0; i < n; i++) {
      const a = x0 + step * (i + 0.22)
      const b = x0 + step * (i + 0.78)
      out.push(stripeY(a, b, y, z0, z1, color))
    }
    return out
  }

  function windowsX(x, y0, y1, z0, z1, n, color) {
    const out = []
    const step = (y1 - y0) / n
    for (let i = 0; i < n; i++) {
      const a = y0 + step * (i + 0.22)
      const b = y0 + step * (i + 0.78)
      out.push(stripeX(x, a, b, z0, z1, color))
    }
    return out
  }

  const ellR = (r) => ({ rx: r * SQRT2 * tileW, ry: r * SQRT2 * tileH })

  /** Vertical cylinder of grid radius r centered at (cx, cy). */
  function cylinder(cx, cy, r, z0, z1, color, { topColor = null } = {}) {
    const [bx, by] = P(cx, cy, z0)
    const [tx, ty] = P(cx, cy, z1)
    const { rx, ry } = ellR(r)
    const side = `M${r2(bx - rx)},${r2(by)} A${r2(rx)},${r2(ry)} 0 0 0 ${r2(bx + rx)},${r2(by)} L${r2(tx + rx)},${r2(ty)} A${r2(rx)},${r2(ry)} 0 0 1 ${r2(tx - rx)},${r2(ty)} Z`
    return [
      { tag: 'path', attrs: { d: side, fill: tone(color, 0.25), stroke: EDGE, 'stroke-width': 0.4 } },
      { tag: 'path', attrs: { d: side, fill: 'url(#isoCylShade)', stroke: 'none', style: 'pointer-events:none' } },
      { tag: 'ellipse', attrs: { cx: r2(tx), cy: r2(ty), rx: r2(rx), ry: r2(ry), fill: topColor || tone(color, -0.1), stroke: EDGE, 'stroke-width': 0.4 } },
    ]
  }

  /** Thin glowing ring (no fill) around a vertical axis. */
  function ring(cx, cy, r, z, color, width = 1) {
    const [x, y] = P(cx, cy, z)
    const { rx, ry } = ellR(r)
    return [
      { tag: 'ellipse', attrs: { cx: r2(x), cy: r2(y), rx: r2(rx), ry: r2(ry), fill: 'none', stroke: color, 'stroke-width': width * 2.6, opacity: 0.2 } },
      { tag: 'ellipse', attrs: { cx: r2(x), cy: r2(y), rx: r2(rx), ry: r2(ry), fill: 'none', stroke: color, 'stroke-width': width } },
    ]
  }

  /** Half-sphere dome of grid radius r and height h sitting at z0. */
  function dome(cx, cy, r, z0, h, color, { opacity = 1, glass = true } = {}) {
    const [bx, by] = P(cx, cy, z0)
    const { rx, ry } = ellR(r)
    const hp = Math.max(h * ZS, ry + 0.5)
    const d = `M${r2(bx - rx)},${r2(by)} A${r2(rx)},${r2(ry)} 0 0 0 ${r2(bx + rx)},${r2(by)} A${r2(rx)},${r2(hp)} 0 0 0 ${r2(bx - rx)},${r2(by)} Z`
    const out = [{ tag: 'path', attrs: { d, fill: color, opacity, stroke: EDGE, 'stroke-width': 0.4 } }]
    if (glass) {
      out.push({ tag: 'path', attrs: { d, fill: 'url(#isoDomeShine)', opacity, stroke: 'none', style: 'pointer-events:none' } })
    }
    return out
  }

  /** Square-based pyramid / spire. */
  function pyramid(x0, y0, x1, y1, z0, zApex, color) {
    const apex = P((x0 + x1) / 2, (y0 + y1) / 2, zApex)
    return [
      poly([P(x1, y0, z0), P(x1, y1, z0), apex], tone(color, 0.15)),
      poly([P(x0, y1, z0), P(x1, y1, z0), apex], tone(color, 0.4)),
    ]
  }

  /** Floating octahedral crystal. */
  function crystal(cx, cy, z, size, color) {
    const top = P(cx, cy, z + size * 1.6)
    const bot = P(cx, cy, z - size * 1.6)
    const l = P(cx - size, cy + size, z)
    const rr = P(cx + size, cy - size, z)
    const f = P(cx + size, cy + size, z)
    return [
      { tag: 'circle', attrs: { cx: r2(f[0]), cy: r2(P(cx, cy, z)[1]), r: r2(size * tileW * 3.2), fill: color, opacity: 0.18 } },
      poly([top, l, f], tone(color, -0.35)),
      poly([top, f, rr], tone(color, -0.05)),
      poly([bot, l, f], tone(color, 0.25)),
      poly([bot, f, rr], tone(color, 0.4)),
    ]
  }

  /** Small radar / comms dish on a mast. */
  function dish(cx, cy, z, size, color = '#d8e4f2') {
    const base = P(cx, cy, z)
    const top = P(cx, cy, z + size * 1.1)
    const w = size * tileW * 0.5
    return [
      line(base, top, STEEL, 0.9),
      { tag: 'ellipse', attrs: { cx: r2(top[0]), cy: r2(top[1] - 1), rx: r2(w), ry: r2(w * 0.55), fill: color, stroke: EDGE, 'stroke-width': 0.4, transform: `rotate(-28 ${r2(top[0])} ${r2(top[1] - 1)})` } },
      ...light([top[0] + w * 0.15, top[1] - 1.5], GLASS, 0.7),
    ]
  }

  // ---- buildings --------------------------------------------------------
  // Each design receives a local frame F and the type color c:
  //   u(f)/v(f): 0..1 fraction of the footprint -> grid coords
  //   S: smallest footprint side (horizontal sizes)
  //   Z: height unit, grows continuously with the level (S .. 2S at max)
  //   B: plate top height (buildings stand on it)
  //   t: visual tier 1..5 (Nv 1-6, 7-12, 13-18, 19-24, 25-30 at max 30);
  //      every tier adds annexes, lights and, at the top, energy effects.
  const designs = {
    gold_mine(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      // ore hopper (gets a storage tank from tier 3)
      out.push(...prism(u(0.08), v(0.1), u(0.42), v(0.44), B, Z * 0.3, METAL))
      out.push(stripeY(u(0.12), u(0.38), v(0.44), Z * 0.12, Z * 0.18, '#ffd54a'))
      if (t >= 2) out.push(...windowsX(u(0.42), v(0.14), v(0.4), Z * 0.21, Z * 0.26, t, GLASS))
      if (t >= 3) {
        out.push(...cylinder(u(0.25), v(0.27), S * 0.1, Z * 0.3, Z * (0.42 + t * 0.03), '#6b7686', { topColor: tone(c, 0.2) }))
        out.push(...ring(u(0.25), v(0.27), S * 0.102, Z * 0.38, c, 0.5))
      }
      // drill derrick
      const x0 = u(0.46), x1 = u(0.8), y0 = v(0.16), y1 = v(0.5), zt = Z * 0.95
      out.push(...prism(x0, y0, x1, y1, B, zt, STEEL, { inset: 0.62, top: -0.3 }))
      const ix = (x1 - x0) * 0.31
      const levels = 2 + t
      for (let k = 0; k < levels; k++) {
        const za = B + (zt - B) * (k / levels)
        const zb = B + (zt - B) * ((k + 1) / levels)
        const ia = ix * (k / levels), ib = ix * ((k + 1) / levels)
        out.push(line(P(x0 + ia, y1 - ia, za), P(x1 - ib, y1 - ib, zb), '#4b5568', 0.6))
        out.push(line(P(x1 - ia, y0 + ia, za), P(x1 - ib, y1 - ib, zb), '#4b5568', 0.6))
        if (t >= 4 && k > 0) out.push(...light(P(x1 - ia, y1 - ia, za), c, 0.45))
      }
      const top = P((x0 + x1) / 2, (y0 + y1) / 2, zt + 0.6)
      if (t >= 4) out.push(line(P(x1 - ix, y1 - ix, zt * 0.85), P(u(0.25), v(0.27), Z * 0.45), '#3b4352', 1.6))
      if (t >= 5) out.push(...beam(top, c, S * 0.6))
      out.push(...light(top, c, 1 + t * 0.15))
      // gold crystals: more (and brighter) as the mine levels up
      const piles = [
        [0.16, 0.58, 0.36, 0.78, 0.32],
        [0.48, 0.6, 0.64, 0.76, 0.22],
        [0.05, 0.76, 0.2, 0.92, 0.2],
        [0.34, 0.74, 0.54, 0.94, 0.28],
        [0.64, 0.78, 0.82, 0.96, 0.26],
      ].slice(0, Math.min(5, t + 1))
      piles.sort((a, b) => a[0] + a[1] - (b[0] + b[1]))
      const gold = t >= 4 ? tone(c, -0.2) : c
      for (const [a, b, a2, b2, hgt] of piles) {
        out.push(...pyramid(u(a), v(b), u(a2), v(b2), B, B + Z * hgt, gold))
      }
      if (t >= 4) out.push(...light(P(u(0.44), v(0.84), B + Z * 0.3), c, 0.8))
      return out
    },

    metal_mine(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      // control block, taller each tier
      out.push(...prism(u(0.62), v(0.06), u(0.94), v(0.34), B, Z * (0.28 + t * 0.04), METAL))
      out.push(...windowsY(u(0.65), u(0.91), v(0.34), Z * 0.16, Z * 0.22, Math.min(t + 1, 4), GLASS))
      if (t >= 3) out.push(...dish(u(0.86), v(0.14), Z * (0.28 + t * 0.04), S * 0.08))
      // secondary crusher from tier 3
      if (t >= 3) {
        out.push(...cylinder(u(0.18), v(0.2), S * 0.12, B, Z * 0.34, '#5b6573', { topColor: '#252d3a' }))
        out.push(...ring(u(0.18), v(0.2), S * 0.122, Z * 0.26, '#ff9f43', 0.5))
      }
      // main crusher
      const mx = u(0.4), my = v(0.42)
      out.push(...cylinder(mx, my, S * 0.24, B, Z * 0.5, '#6b7686', { topColor: '#252d3a' }))
      const mouth = P(mx, my, Z * 0.5)
      const mr = ellR(S * 0.15)
      out.push({ tag: 'ellipse', attrs: { cx: r2(mouth[0]), cy: r2(mouth[1]), rx: r2(mr.rx), ry: r2(mr.ry), fill: t >= 5 ? '#ff9f43' : c, opacity: 0.9 } })
      for (let k = 0; k < Math.min(t, 4); k++) {
        out.push(...ring(mx, my, S * 0.245, Z * (0.12 + k * 0.1), '#ff9f43', 0.55))
      }
      if (t >= 5) out.push(...light(mouth, '#ff9f43', 1.4))
      // conveyor arm to the ore pile
      const a0 = P(mx + S * 0.08, my + S * 0.08, Z * 0.45)
      const a1 = P(u(0.75), v(0.78), B + Z * 0.12)
      out.push(line(a0, a1, '#3b4352', 2.2))
      out.push(line(a0, a1, '#9aa5b1', 0.6))
      const ore = [[0.62, 0.7, 0.1], [0.76, 0.66, 0.09], [0.7, 0.82, 0.11], [0.84, 0.8, 0.08], [0.56, 0.86, 0.08], [0.86, 0.9, 0.07], [0.46, 0.76, 0.07]]
        .slice(0, Math.min(7, 2 + t))
        .sort((a, b) => a[0] + a[1] - (b[0] + b[1]))
      for (const [a, b, s] of ore) {
        out.push(...prism(u(a), v(b), u(a) + S * s, v(b) + S * s, B, B + S * s * (1 + t * 0.12), c, { top: -0.25 }))
      }
      return out
    },

    power_plant(F, c) {
      const { u, v, S, Z, B, t, cx, cy } = F
      const out = []
      const pz = Z * 0.6
      const pylon = (a, b) => [
        ...prism(u(a) - 0.8, v(b) - 0.8, u(a) + 0.8, v(b) + 0.8, B, pz, METAL),
        ...(t >= 2 ? [stripeY(u(a) - 0.8, u(a) + 0.8, v(b) + 0.8, pz * 0.6, pz * 0.7, c)] : []),
      ]
      const pylons = t >= 3 ? [[0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]] : [[0.88, 0.12], [0.12, 0.88]]
      const orb = P(cx, cy, Z * 0.66)
      const back = pylons.filter(([a, b]) => a + b <= 1)
      const front = pylons.filter(([a, b]) => a + b > 1)
      for (const [a, b] of back) out.push(...pylon(a, b))
      // reactor core
      out.push(...cylinder(cx, cy, S * 0.3, B, Z * 0.24, '#33465e'))
      out.push(...cylinder(cx, cy, S * 0.31, Z * 0.24, Z * 0.3, c, { topColor: tone(c, -0.3) }))
      out.push(...cylinder(cx, cy, S * 0.21, Z * 0.3, Z * 0.52, '#3b5373'))
      for (let k = 0; k < Math.min(t, 3); k++) out.push(...ring(cx, cy, S * 0.215, Z * (0.36 + k * 0.06), c, 0.7))
      out.push(...dome(cx, cy, S * 0.2, Z * 0.52, Z * 0.3, c))
      for (const [a, b] of back) {
        out.push(line(P(u(a), v(b), pz), orb, c, 0.5, { opacity: 0.8 }))
        out.push(...light(P(u(a), v(b), pz + 0.3), c, 0.9))
      }
      if (t >= 5) out.push(...beam(orb, c, S * 0.7))
      out.push(...light(orb, c, 1.6 + t * 0.35))
      if (t >= 4) out.push(...ring(cx, cy, S * 0.34, Z * 0.66, c, 0.6))
      for (const [a, b] of front) {
        out.push(...pylon(a, b))
        out.push(line(P(u(a), v(b), pz), orb, c, 0.5, { opacity: 0.8 }))
        out.push(...light(P(u(a), v(b), pz + 0.3), c, 0.9))
      }
      // electric arcs between pylons (tier 4+)
      if (t >= 4) {
        for (let i = 0; i < pylons.length; i++) {
          const [a, b] = pylons[i]
          const [a2, b2] = pylons[(i + 1) % pylons.length]
          if (a !== a2 && b !== b2) continue
          out.push(line(P(u(a), v(b), pz), P(u(a2), v(b2), pz), c, 0.4, { opacity: 0.55, 'stroke-dasharray': '1.5 1' }))
        }
      }
      return out
    },

    warehouse(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      const x0 = u(0.08), x1 = u(0.92), y0 = v(0.06), y1 = v(0.66), zt = Z * 0.32
      out.push(...prism(x0, y0, x1, y1, B, zt, METAL, { top: 0.15 }))
      const ribs = 5 + t
      for (let k = 1; k < ribs; k++) {
        const y = y0 + ((y1 - y0) * k) / ribs
        out.push(line(P(x0, y, zt), P(x1, y, zt), tone(c, 0.1), 0.9))
      }
      out.push(poly([P(x0, y0, zt), P(x1, y0, zt), P(x1, y1, zt), P(x0, y1, zt)], 'none', { stroke: c, 'stroke-width': t >= 5 ? 1.4 : 0.8 }))
      // rooftop units
      if (t >= 2) out.push(...prism(u(0.18), v(0.14), u(0.38), v(0.3), zt, zt + Z * 0.08, METAL_DARK))
      if (t >= 3) out.push(...cylinder(u(0.7), v(0.22), S * 0.08, zt, zt + Z * 0.14, '#5b6573', { topColor: c }))
      if (t >= 4) out.push(...dish(u(0.3), v(0.5), zt, S * 0.07))
      // big door + side windows
      out.push(stripeY(u(0.3), u(0.7), y1, B, zt * 0.72, '#1a2130', 1))
      out.push(stripeY(u(0.3), u(0.7), y1, zt * 0.68, zt * 0.76, '#ffb347'))
      out.push(...windowsX(x1, y0, y1, zt * 0.55, zt * 0.75, 3 + t, GLASS))
      // containers, stacked higher at higher tiers
      const cols = [[0.1, c], [0.38, '#4fa3a5'], [0.64, '#7b8798']]
      const stack = t >= 4 ? 3 : t >= 2 ? 2 : 1
      const ch = Z * 0.12
      for (const [a, col] of cols) {
        for (let k = 0; k < stack; k++) {
          const hue = k % 2 ? tone(col, 0.2) : col
          out.push(...prism(u(a), v(0.74), u(a + 0.24), v(0.94), B + ch * k, B + ch * (k + 1), hue))
        }
      }
      // gantry crane over the yard
      if (t >= 3) {
        const gz = B + ch * stack + Z * 0.08
        out.push(line(P(u(0.06), v(0.84), B), P(u(0.06), v(0.84), gz), '#ffd54a', 1))
        out.push(line(P(u(0.96), v(0.84), B), P(u(0.96), v(0.84), gz), '#ffd54a', 1))
        out.push(line(P(u(0.06), v(0.84), gz), P(u(0.96), v(0.84), gz), '#ffd54a', 1.2))
        out.push(...light(P(u(0.96), v(0.84), gz + 0.3), '#ffb347', 0.6))
      }
      if (t >= 5) out.push(...light(P(x1, y1, zt + 0.3), c, 1), ...light(P(x0, y1, zt + 0.3), c, 1))
      return out
    },

    command_center(F, c) {
      const { u, v, S, Z, B, t, cx, cy } = F
      const out = []
      const z1 = Z * 0.12, z2 = Z * 0.24, zT = Z * 0.55
      // side towers behind the main one (tier 3+)
      const sideTower = (a, b) => [
        ...cylinder(u(a), v(b), S * 0.06, z1, z1 + S * 0.05 * t, '#4a5a72'),
        ...ring(u(a), v(b), S * 0.062, z1 + S * 0.035 * t, c, 0.5),
        ...light(P(u(a), v(b), z1 + S * 0.05 * t + 0.4), c, 0.8),
      ]
      out.push(...prism(u(0.04), v(0.04), u(0.96), v(0.96), B, z1, METAL))
      out.push(...windowsY(u(0.08), u(0.92), v(0.96), Z * 0.05, Z * 0.09, 6 + t, GLASS))
      out.push(...windowsX(u(0.96), v(0.08), v(0.92), Z * 0.05, Z * 0.09, 6 + t, GLASS))
      if (t >= 3) out.push(...sideTower(0.12, 0.12))
      out.push(...prism(u(0.18), v(0.18), u(0.82), v(0.82), z1, z2, tone(c, 0.35), { inset: 0.12, top: 0.1 }))
      if (t >= 2) out.push(stripeY(u(0.24), u(0.76), v(0.82), z1 + Z * 0.04, z1 + Z * 0.06, c))
      out.push(...dish(u(0.72), v(0.28), z2, S * 0.1))
      if (t >= 4) out.push(...dish(u(0.28), v(0.72), z2, S * 0.08))
      // central tower
      out.push(...cylinder(cx, cy, S * 0.15, z2, zT, '#4a5a72'))
      const rings = t + 1
      for (let k = 0; k < rings; k++) out.push(...ring(cx, cy, S * 0.152, z2 + ((zT - z2) * (k + 1)) / (rings + 1), c, 0.6))
      out.push(...cylinder(cx, cy, S * 0.19, zT, zT + Z * 0.05, c))
      out.push(...dome(cx, cy, S * 0.14, zT + Z * 0.05, Z * 0.12, GLASS))
      const tip = P(cx, cy, zT + S * (0.25 + t * 0.03))
      out.push(line(P(cx, cy, zT + Z * 0.12), tip, STEEL, 0.9))
      if (t >= 5) {
        out.push(...ring(cx, cy, S * 0.22, zT + Z * 0.2, c, 0.9))
        out.push(...beam(tip, c, S * 0.35))
      }
      out.push(...light(tip, '#ff5a5a', 1.1))
      if (t >= 3) {
        out.push(...sideTower(0.88, 0.12))
        out.push(...sideTower(0.12, 0.88))
      }
      if (t >= 4) out.push(...sideTower(0.88, 0.88))
      out.push(...light(P(u(0.04), v(0.96), z1 + 0.3), c, 1))
      out.push(...light(P(u(0.96), v(0.04), z1 + 0.3), c, 1))
      out.push(...light(P(u(0.96), v(0.96), z1 + 0.3), c, 1))
      return out
    },

    aircraft_hangar(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      const x0 = u(0.08), x1 = u(0.92), xm = (x0 + x1) / 2
      const y0 = v(0.06), y1 = v(0.66)
      const zw = Z * 0.28, zr = Z * 0.46
      out.push(poly([P(x1, y0, B), P(x1, y1, B), P(x1, y1, zw), P(x1, y0, zw)], tone(METAL, 0.2)))
      out.push(...windowsX(x1, y0 + 2, y1 - 2, zw * 0.6, zw * 0.8, 4 + t, tone(c, -0.3)))
      out.push(poly([P(x0, y0, zw), P(xm, y0, zr), P(xm, y1, zr), P(x0, y1, zw)], tone(c, 0.05)))
      out.push(poly([P(xm, y0, zr), P(x1, y0, zw), P(x1, y1, zw), P(xm, y1, zr)], tone(c, 0.25)))
      const ribs = 6 + t
      for (let k = 1; k < ribs; k++) {
        const y = y0 + ((y1 - y0) * k) / ribs
        out.push(line(P(x0, y, zw), P(xm, y, zr), tone(c, 0.45), 0.5))
        out.push(line(P(xm, y, zr), P(x1, y, zw), tone(c, 0.55), 0.5))
      }
      out.push(line(P(xm, y0, zr), P(xm, y1, zr), t >= 4 ? c : tone(c, -0.4), t >= 4 ? 1.4 : 0.8))
      if (t >= 4) for (let k = 0; k <= 3; k++) out.push(...light(P(xm, y0 + ((y1 - y0) * k) / 3, zr + 0.3), c, 0.6))
      // gable end with the big door
      out.push(poly([P(x0, y1, B), P(x1, y1, B), P(x1, y1, zw), P(xm, y1, zr), P(x0, y1, zw)], tone(METAL, 0.4)))
      const d0 = u(0.24), d1 = u(0.76)
      out.push(poly([P(d0, y1, B), P(d1, y1, B), P(d1, y1, zw * 1.05), P(xm, y1, zr * 0.82), P(d0, y1, zw * 1.05)], '#0d1220', { stroke: c, 'stroke-width': 1 }))
      out.push(poly([P(d0, y1, B), P(d1, y1, B), P(d1, y1, B + 1.2), P(d0, y1, B + 1.2)], c, { stroke: 'none', opacity: 0.7 }))
      // landing pad
      const pc = [u(0.44), v(0.84)]
      const pr = Math.min(F.w * 0.3, F.h * 0.12)
      const pad = P(pc[0], pc[1], B + 0.05)
      const { rx, ry } = ellR(pr)
      out.push({ tag: 'ellipse', attrs: { cx: r2(pad[0]), cy: r2(pad[1]), rx: r2(rx), ry: r2(ry), fill: '#1a2130', stroke: '#ffd54a', 'stroke-width': 0.9 } })
      out.push({ tag: 'ellipse', attrs: { cx: r2(pad[0]), cy: r2(pad[1]), rx: r2(rx * 0.6), ry: r2(ry * 0.6), fill: 'none', stroke: c, 'stroke-width': 0.7, 'stroke-dasharray': '2 1.5' } })
      if (t >= 2) {
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * Math.PI * 2 + Math.PI / 4
          out.push(...light(P(pc[0] + Math.cos(ang) * pr, pc[1] + Math.sin(ang) * pr, B + 0.1), '#ffd54a', 0.45))
        }
      }
      // parked ship (tier 3+), bigger at tier 5
      if (t >= 3) out.push(...ship(pc[0], pc[1], B + 1.5, pr * (t >= 5 ? 0.75 : 0.55), c))
      else out.push(line(P(pc[0] - pr * 0.3, pc[1], B + 0.05), P(pc[0] + pr * 0.3, pc[1], B + 0.05), '#ffd54a', 0.9))
      // control tower beside the pad
      if (t >= 2) {
        const tx = u(0.93), ty = v(0.74)
        const tz = Z * (0.2 + t * 0.04)
        out.push(...cylinder(tx, ty, S * 0.035, B, tz, METAL))
        out.push(...cylinder(tx, ty, S * 0.06, tz, tz + Z * 0.05, tone(c, 0.2), { topColor: GLASS }))
        out.push(...light(P(tx, ty, tz + Z * 0.12), '#ff5a5a', 0.7))
      }
      return out
    },

    protector_fort(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      const x0 = u(0.12), x1 = u(0.88), y0 = v(0.1), y1 = v(0.9)
      const zw = Z * 0.24, tr = S * (0.1 + t * 0.006), zt = Z * (0.34 + t * 0.03)
      const body = tone(c, 0.45)
      const tower = (gx, gy) => [
        ...cylinder(gx, gy, tr, B, zt, body),
        ...(t >= 2 ? ring(gx, gy, tr * 1.02, zt * 0.7, c, 0.5) : []),
        ...(t >= 3 ? dome(gx, gy, tr * 0.9, zt, Z * 0.08, tone(c, 0.15)) : []),
        ...light(P(gx, gy, zt + (t >= 3 ? Z * 0.09 : 0.5)), c, 0.9),
      ]
      out.push(...tower(x0, y0))
      out.push(...prism(x0, y0, x1, y1, B, zw, body, { top: 0.05 }))
      const merlons = 4 + t
      for (let k = 0; k < merlons; k++) {
        const a = x0 + ((x1 - x0) * (k + 0.3)) / merlons
        out.push(...prism(a, y1 - 1.6, a + (x1 - x0) / (merlons * 2), y1, zw, zw + 1.6, body))
      }
      // central vault, taller and capped with a beacon at high tiers
      const vz = zw + Z * (0.14 + t * 0.03)
      out.push(...prism(u(0.34), v(0.34), u(0.66), v(0.66), zw, vz, METAL, { inset: 0.15 }))
      const ey = v(0.66), ez = (zw + vz) / 2
      out.push(poly([P(u(0.44), ey, ez + 2), P(u(0.56), ey, ez + 2), P(u(0.56), ey, ez - 0.5), P(u(0.5), ey, ez - 2.5), P(u(0.44), ey, ez - 0.5)], c, { stroke: '#ffffff', 'stroke-width': 0.4 }))
      if (t >= 4) out.push(...light(P(u(0.5), v(0.5), vz + 0.5), c, 1.2))
      out.push(stripeY(x0 + 1, x1 - 1, y1, zw * 0.45, zw * 0.6, c, 0.85))
      out.push(stripeX(x1, y0 + 1, y1 - 1, zw * 0.45, zw * 0.6, c, 0.85))
      if (t >= 4) {
        out.push(stripeY(x0 + 1, x1 - 1, y1, zw * 0.2, zw * 0.28, c, 0.6))
        out.push(stripeX(x1, y0 + 1, y1 - 1, zw * 0.2, zw * 0.28, c, 0.6))
      }
      out.push(...tower(x1, y0))
      out.push(...tower(x0, y1))
      out.push(...tower(x1, y1))
      // energy shield over the whole fort
      if (t >= 5) {
        out.push(...dome(F.cx, F.cy, Math.min(F.w, F.h) * 0.52, B, Z * 0.75, c, { opacity: 0.13, glass: false }))
        out.push(...ring(F.cx, F.cy, Math.min(F.w, F.h) * 0.52, B + 0.2, c, 0.5))
      }
      return out
    },

    research_center(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      out.push(...dish(u(0.06), v(0.2), B, S * 0.3))
      out.push(...prism(u(0.03), v(0.14), u(0.97), v(0.86), B, Z * 0.18, METAL))
      out.push(stripeY(u(0.05), u(0.95), v(0.86), Z * 0.08, Z * 0.12, GLASS))
      if (t >= 3) out.push(stripeY(u(0.05), u(0.95), v(0.86), Z * 0.03, Z * 0.05, c))
      out.push(...windowsX(u(0.97), v(0.2), v(0.8), Z * 0.07, Z * 0.13, 2 + t, GLASS))
      const rDome = Math.min(F.h * 0.28, F.w * 0.12)
      const domes = [0.22, 0.5, 0.78]
      domes.forEach((a, i) => {
        const big = i === 1 && t >= 3
        const r = big ? rDome * 1.15 : rDome
        const base = Z * 0.22 + (big ? Z * 0.06 : 0)
        out.push(...cylinder(u(a), v(0.5), r * 1.08, Z * 0.18, base, tone(c, 0.3)))
        if (t >= 2) out.push(...ring(u(a), v(0.5), r * 1.09, Z * 0.2, c, 0.5))
        const dh = S * (0.4 + t * 0.04)
        out.push(...dome(u(a), v(0.5), r, base, dh, c, { opacity: 0.92 }))
        if (t >= 4) out.push(...light(P(u(a), v(0.5), base + dh * 0.95), c, 0.8))
        if (big && t >= 5) out.push(...beam(P(u(a), v(0.5), base + dh), c, S * 0.5))
      })
      // comms masts (one more at tier 3)
      const mast = (a, b, h) => {
        const tip = P(u(a), v(b), Z * h)
        return [
          line(P(u(a), v(b), Z * 0.18), tip, STEEL, 0.9),
          line(P(u(a), v(b), Z * h * 0.75), P(u(a) + 2, v(b) - 2, Z * h * 0.75), STEEL, 0.6),
          ...light(tip, c, 1),
        ]
      }
      out.push(...mast(0.93, 0.25, 0.85 + t * 0.05))
      if (t >= 3) out.push(...mast(0.36, 0.2, 0.7 + t * 0.04))
      if (t >= 4) out.push(...dish(u(0.64), v(0.22), Z * 0.18, S * 0.12))
      return out
    },

    defense_center(F, c) {
      const { u, v, S, Z, B, t, cx, cy } = F
      const out = []
      const pz = Z * (0.2 + t * 0.03)
      const pylon = (a, b) => [
        ...prism(u(a) - 1.5, v(b) - 1.5, u(a) + 1.5, v(b) + 1.5, Z * 0.1, pz, tone(c, 0.2)),
        ...(t >= 3 ? [stripeY(u(a) - 1.5, u(a) + 1.5, v(b) + 1.5, pz * 0.7, pz * 0.8, GLASS)] : []),
        ...light(P(u(a), v(b), pz + 0.3), GLASS, 0.9),
      ]
      out.push(...prism(u(0.04), v(0.04), u(0.96), v(0.96), B, Z * 0.1, '#1d3263', { top: -0.05 }))
      out.push(...windowsY(u(0.08), u(0.92), v(0.96), Z * 0.04, Z * 0.07, 5 + t, GLASS))
      out.push(...windowsX(u(0.96), v(0.08), v(0.92), Z * 0.04, Z * 0.07, 5 + t, GLASS))
      out.push(...pylon(0.14, 0.14))
      out.push(...pylon(0.86, 0.14))
      out.push(...pylon(0.14, 0.86))
      out.push(...prism(u(0.3), v(0.3), u(0.7), v(0.7), Z * 0.1, Z * 0.3, c, { inset: 0.25 }))
      if (t >= 2) out.push(...ring(cx, cy, S * 0.16, Z * 0.31, GLASS, 0.6))
      out.push(...pyramid(u(0.42), v(0.42), u(0.58), v(0.58), Z * 0.3, Z * 0.72, tone(c, -0.3)))
      const apex = P(cx, cy, Z * 0.74)
      if (t >= 4) out.push(...crystal(cx, cy, Z * 0.86, S * 0.04, tone(c, -0.5)))
      if (t >= 5) out.push(...beam(apex, GLASS, S * 0.35))
      out.push(...light(apex, GLASS, 1.3 + t * 0.2))
      out.push(...pylon(0.86, 0.86))
      // links between pylons and spire (tier 3+)
      if (t >= 3) {
        for (const [a, b] of [[0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86]]) {
          out.push(line(P(u(a), v(b), pz), apex, GLASS, 0.4, { opacity: 0.5 }))
        }
      }
      out.push(...dome(cx, cy, S * 0.46, B, Z * 0.62, c, { opacity: 0.08 + t * 0.02, glass: false }))
      out.push(...ring(cx, cy, S * 0.46, B + 0.2, GLASS, 0.5))
      return out
    },

    artillery(F, c) {
      const { u, v, S, Z, B, t, cx, cy } = F
      const out = []
      out.push(...cylinder(cx, cy, S * 0.36, B, Z * 0.18, METAL_DARK))
      out.push(...ring(cx, cy, S * 0.365, Z * 0.12, c, 0.5))
      // armour skirts (tier 4+)
      if (t >= 4) out.push(...cylinder(cx, cy, S * 0.3, Z * 0.18, Z * 0.22, tone(c, 0.4)))
      const tz = t >= 4 ? Z * 0.22 : Z * 0.18
      out.push(...prism(u(0.28), v(0.26), u(0.74), v(0.66), tz, tz + Z * 0.24, c, { inset: 0.12 }))
      out.push(stripeY(u(0.34), u(0.68), v(0.66), tz + Z * 0.1, tz + Z * 0.15, GLASS))
      if (t >= 5) out.push(...dish(u(0.5), v(0.4), tz + Z * 0.24, S * 0.1))
      // more and longer barrels as it levels up
      const barrels = t >= 5 ? [0.36, 0.46, 0.56, 0.66] : t >= 3 ? [0.38, 0.51, 0.64] : [0.42, 0.58]
      const reach = 1.02 + t * 0.03
      const bz = tz + Z * 0.15
      for (const a of barrels) {
        out.push(line(P(u(a), v(0.62), bz), P(u(a), v(reach), bz + Z * 0.05), '#1c2433', 2.2))
        out.push(line(P(u(a), v(0.62), bz), P(u(a), v(reach), bz + Z * 0.05), STEEL, 0.8))
        out.push(...light(P(u(a), v(reach + 0.02), bz + Z * 0.05), '#ffb347', 0.5))
      }
      return out
    },

    defense_block(F, c) {
      const { u, v, S, Z, B, t } = F
      const out = []
      const zw = Z * 0.38
      out.push(...prism(u(0.06), v(0.06), u(0.94), v(0.94), B, zw, tone(c, 0.35)))
      out.push(stripeY(u(0.1), u(0.9), v(0.94), Z * 0.18, Z * 0.24, GLASS))
      out.push(stripeX(u(0.94), v(0.1), v(0.9), Z * 0.18, Z * 0.24, GLASS))
      if (t >= 3) {
        out.push(stripeY(u(0.1), u(0.9), v(0.94), Z * 0.06, Z * 0.09, c))
        out.push(stripeX(u(0.94), v(0.1), v(0.9), Z * 0.06, Z * 0.09, c))
      }
      let z = zw
      // extra armoured tiers
      const layers = t >= 4 ? 2 : 1
      for (let k = 0; k < layers; k++) {
        const nz = z + Z * 0.1
        out.push(...prism(u(0.06 + k * 0.1), v(0.06 + k * 0.1), u(0.94 - k * 0.1), v(0.94 - k * 0.1), z, nz, tone(c, 0.15 + k * 0.1), { inset: 0.18 }))
        z = nz
      }
      // corner emitters (tier 2+)
      if (t >= 2) {
        for (const [a, b] of [[0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86]]) {
          out.push(line(P(u(a), v(b), zw), P(u(a), v(b), zw + Z * 0.12), STEEL, 0.8))
          out.push(...light(P(u(a), v(b), zw + Z * 0.13), c, 0.5))
        }
      }
      out.push(...light(P(u(0.5), v(0.5), z + 0.4), c, 1 + t * 0.15))
      // floating shield panel
      if (t >= 5) {
        const pz = z + Z * 0.22
        out.push(poly([P(u(0.1), v(0.1), pz), P(u(0.9), v(0.1), pz), P(u(0.9), v(0.9), pz), P(u(0.1), v(0.9), pz)], c, { opacity: 0.25, stroke: GLASS, 'stroke-width': 0.6 }))
      }
      return out
    },

    plasma_cannon(F, c) {
      const { v, S, Z, B, t, cx, cy } = F
      const out = []
      out.push(...cylinder(cx, cy, S * 0.37, B, Z * 0.16, METAL_DARK))
      out.push(...cylinder(cx, cy, S * 0.27, Z * 0.16, Z * 0.24, c))
      if (t >= 2) out.push(...ring(cx, cy, S * 0.372, Z * 0.1, c, 0.5))
      const core = P(cx, cy, Z * 0.42)
      const rad = S * (0.22 + t * 0.012) * tileW * 1.25
      out.push({ tag: 'circle', attrs: { cx: r2(core[0]), cy: r2(core[1]), r: r2(rad), fill: tone(c, 0.3), stroke: EDGE, 'stroke-width': 0.4 } })
      out.push({ tag: 'circle', attrs: { cx: r2(core[0]), cy: r2(core[1]), r: r2(rad), fill: 'url(#isoDomeShine)', stroke: 'none' } })
      // longer barrel each tier, with magnetic coils from tier 3
      const reach = 1.06 + t * 0.04
      const b0 = P(cx, cy + S * 0.05, Z * 0.42)
      const muzzle = P(cx, v(reach), Z * 0.5)
      out.push(line(b0, muzzle, '#1c2433', 3 + (t >= 4 ? 0.8 : 0)))
      out.push(line(b0, muzzle, '#cfe8ff', 1.1))
      if (t >= 3) {
        const coils = t - 1
        for (let k = 1; k <= coils; k++) {
          const f = 0.25 + (0.6 * k) / coils
          const p = [b0[0] + (muzzle[0] - b0[0]) * f, b0[1] + (muzzle[1] - b0[1]) * f]
          out.push({ tag: 'ellipse', attrs: { cx: r2(p[0]), cy: r2(p[1]), rx: 1.2, ry: 2, fill: 'none', stroke: c, 'stroke-width': 0.7, transform: `rotate(-63 ${r2(p[0])} ${r2(p[1])})` } })
        }
      }
      out.push(...light(muzzle, c, 1.1 + t * 0.2))
      out.push(...light(core, c, 0.8 + t * 0.12))
      return out
    },

    cosmic_ray(F, c) {
      const { u, v, S, Z, B, t, cx, cy } = F
      const out = []
      out.push(...cylinder(cx, cy, S * 0.4, B, Z * 0.12, METAL_DARK))
      out.push(...ring(cx, cy, S * 0.405, Z * 0.08, c, 0.6))
      // support struts (tier 4+)
      const struts = t >= 4 ? [[0.18, 0.5], [0.5, 0.18]] : []
      for (const [a, b] of struts) out.push(line(P(u(a), v(b), Z * 0.12), P(cx, cy, Z * 0.5), STEEL, 1))
      out.push(...prism(u(0.36), v(0.36), u(0.64), v(0.64), Z * 0.12, Z * 0.62, tone(c, 0.35), { inset: 0.55 }))
      for (let k = 0; k < t; k++) {
        const f = (k + 1) / (t + 1)
        out.push(...ring(cx, cy, S * (0.22 - f * 0.12), Z * (0.14 + f * 0.48), c, 0.7))
      }
      for (const [a, b] of t >= 4 ? [[0.82, 0.5], [0.5, 0.82]] : []) out.push(line(P(u(a), v(b), Z * 0.12), P(cx, cy, Z * 0.5), STEEL, 1))
      const cz = Z * 0.8
      out.push(line(P(cx, cy, Z * 0.7), P(cx, cy, Z * (1.1 + t * 0.06)), c, 1 + t * 0.2, { opacity: 0.3 + t * 0.05 }))
      out.push(...crystal(cx, cy, cz, S * (0.06 + t * 0.008), tone(c, -0.4)))
      if (t >= 5) out.push(...ring(cx, cy, S * 0.18, cz, c, 0.8))
      return out
    },
  }

  function fallback(F, c) {
    const { u, v, S, Z, B, t } = F
    return [
      ...prism(u(0.15), v(0.15), u(0.85), v(0.85), B, Z * 0.35, tone(c, 0.3), { inset: 0.1 }),
      ...light(P(F.cx, F.cy, Z * 0.38), c, 1 + t * 0.15),
    ]
  }

  /** Vertical energy beam rising from p (top-tier effect). */
  function beam(p, color, height) {
    const top = [p[0], p[1] - height * ZS]
    return [
      line(p, top, color, 4, { opacity: 0.15 }),
      line(p, top, color, 1.4, { opacity: 0.45 }),
      line(p, top, '#ffffff', 0.5, { opacity: 0.8 }),
    ]
  }

  /** Small parked starship (hangar pad). */
  function ship(cx, cy, z, size, color) {
    const nose = P(cx - size, cy - size, z)
    const tail = P(cx + size * 0.7, cy + size * 0.7, z)
    const wl = P(cx - size * 0.1, cy + size * 0.9, z)
    const wr = P(cx + size * 0.9, cy - size * 0.1, z)
    const top = P(cx, cy, z + size * 0.35)
    return [
      poly([nose, wl, tail, wr], tone(color, 0.3)),
      poly([nose, top, wr], tone('#d4e4f7', 0.1)),
      poly([nose, wl, top], '#d4e4f7'),
      poly([top, wl, tail, wr], tone('#d4e4f7', 0.3)),
      ...light(tail, GLASS, 0.6),
    ]
  }

  /**
   * Base plate: dark platform with a glowing rim in the type color. Higher
   * tiers get a thicker plate, lit trim, corner beacons and finally an aura.
   */
  function plate(x, y, w, h, color, t, { selected = false, busy = false } = {}) {
    const m = 0.4
    const x0 = x + m, y0 = y + m, x1 = x + w - m, y1 = y + h - m
    const ph = plateHeight(t)
    const out = []
    if (t >= 5) {
      const g = 2.5
      out.push(poly([P(x - g, y - g), P(x + w + g, y - g), P(x + w + g, y + h + g), P(x - g, y + h + g)], color, { stroke: 'none', opacity: 0.12 }))
      out.push(poly([P(x - g / 2, y - g / 2), P(x + w + g / 2, y - g / 2), P(x + w + g / 2, y + h + g / 2), P(x - g / 2, y + h + g / 2)], color, { stroke: 'none', opacity: 0.12 }))
    }
    out.push(...prism(x0, y0, x1, y1, 0, ph, METAL_DARK, { top: 0.1 }))
    if (t >= 3) {
      out.push(stripeY(x0 + 0.5, x1 - 0.5, y1, ph * 0.35, ph * 0.6, color, 0.9))
      out.push(stripeX(x1, y0 + 0.5, y1 - 0.5, ph * 0.35, ph * 0.6, color, 0.9))
    }
    const rim = (inset) =>
      pts([P(x0 + inset, y0 + inset, ph), P(x1 - inset, y0 + inset, ph), P(x1 - inset, y1 - inset, ph), P(x0 + inset, y1 - inset, ph)])
    out.push({
      tag: 'polygon',
      attrs: {
        points: rim(0),
        fill: 'none',
        stroke: selected ? '#ffffff' : busy ? '#f4c542' : color,
        'stroke-width': selected ? 1.8 : busy ? 1.5 : 0.6 + t * 0.15,
        'stroke-dasharray': busy ? '3 2' : null,
        opacity: selected || busy ? 1 : 0.85,
      },
    })
    if (t >= 5) out.push({ tag: 'polygon', attrs: { points: rim(1.2), fill: 'none', stroke: color, 'stroke-width': 0.5, opacity: 0.6 } })
    if (t >= 2) {
      const size = 0.4 + t * 0.12
      for (const [gx, gy] of [[x0, y1], [x1, y1], [x1, y0]]) out.push(...light(P(gx, gy, ph), color, size))
    }
    return out
  }

  function plateHeight(t) {
    return t >= 3 ? 1.6 : 1
  }

  /** Visual tier 1..5 from level progress (level 1 .. max_level). */
  function tierOf(level, maxLevel) {
    const max = Math.max(1, maxLevel || 30)
    const p = max > 1 ? Math.min(1, Math.max(0, (level - 1) / (max - 1))) : 1
    return { p, t: Math.min(5, 1 + Math.floor(p * 5)) }
  }

  /**
   * Shapes for one structure. `s` needs x, y, level and type
   * { key, width, height, color, max_level }.
   */
  function shapes(s, state = {}) {
    const w = s.type.width
    const h = s.type.height
    const x = s.x
    const y = s.y
    const color = s.type.color || '#5ab0ff'
    const { p, t } = tierOf(s.level || 1, s.max_level || s.type.max_level)
    const S = Math.min(w, h)
    const F = {
      w,
      h,
      S,
      Z: S * (1 + 0.8 * p), // height grows 80% from level 1 to max level
      B: plateHeight(t),
      t,
      p,
      u: (f) => x + f * w,
      v: (f) => y + f * h,
      cx: x + w / 2,
      cy: y + h / 2,
    }
    const draw = designs[s.type.key] || fallback
    return { plate: plate(x, y, w, h, color, t, state), building: draw(F, color), tier: t }
  }

  /** Screen anchor for the level pill: just below the plate's front corner. */
  function labelAnchor(s) {
    const p = iso(s.x + s.type.width, s.y + s.type.height)
    return { x: p.x, y: p.y + 4 }
  }

  return { shapes, labelAnchor, tierOf, ZS }
}
