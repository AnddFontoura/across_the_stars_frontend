<script setup>
import { computed, onUnmounted, reactive, ref } from 'vue'
import { CLASS_LABEL, shipPath, weaponOf } from './battleArt'

/**
 * Face-to-face duel scene.
 *
 * The player's fleet formation is on the left, the opponent's mirrored on the
 * right, front rows facing each other across the centre. Purely visual: the
 * parent (BattleBoard) owns the battle state and drives the scene through the
 * exposed API while it replays the server's events:
 *
 *   fire({...})    → muzzle flash + weapon projectiles; returns travel ms
 *   impact({...})  → shield flashes, hull hits, kills, floating numbers
 *   shieldPulse()  → shield regeneration shimmer
 *
 * Stacks are read straight from the fleet objects passed in, so damage the
 * parent applies (quantity, shield, hull) shows up immediately.
 */
const props = defineProps({
  left: { type: Object, default: null },
  right: { type: Object, default: null },
  formation: { type: Object, default: () => ({ rows: 3, cols: 4 }) },
  round: { type: Number, default: 0 },
  speed: { type: Number, default: 1 },
  skipping: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

// ---- geometry ---------------------------------------------------------------
const W = 200
const H = 130
const MID = W / 2
const FRONT = 22 // distance from the centre line to each front row
const ROW_GAP = 23
const COL_GAP = 22

function sideOf(fleetId) {
  return props.left && props.left.id === fleetId ? 'L' : 'R'
}
function fleetBy(fleetId) {
  if (props.left?.id === fleetId) return props.left
  if (props.right?.id === fleetId) return props.right
  return null
}
function slotXY(side, pos) {
  const { cols } = props.formation
  const r = Math.floor(pos / cols)
  const c = pos % cols
  const dir = side === 'L' ? -1 : 1
  return { x: MID + dir * (FRONT + r * ROW_GAP), y: H / 2 + 6 + (c - (cols - 1) / 2) * COL_GAP }
}
function unitXY(fleetId, stackId) {
  const st = fleetBy(fleetId)?.ships?.find((s) => s.id === stackId)
  return st ? slotXY(sideOf(fleetId), st.position) : null
}

// Ship clusters: more icons for small hulls, fewer for capital ships; the
// count shrinks as the stack loses ships.
const CLASS_ART = {
  fighter: { max: 5, scale: 0.42, spread: 1 },
  frigate: { max: 4, scale: 0.55, spread: 1.2 },
  cruiser: { max: 3, scale: 0.72, spread: 1.35 },
  battleship: { max: 2, scale: 1.0, spread: 1.45 },
}
const LAYOUTS = [
  [],
  [[0, 0]],
  [[1.6, -2.6], [-1.6, 2.6]],
  [[2.6, 0], [-1.8, -3.4], [-1.8, 3.4]],
  [[3.4, 0], [0, -3.4], [0, 3.4], [-3.4, 0]],
  [[3.6, 0], [0.6, -3.6], [0.6, 3.6], [-2.8, -1.8], [-2.8, 1.8]],
]
function clusterOf(stack) {
  const art = CLASS_ART[stack.class] || CLASS_ART.cruiser
  const maxN = Math.max(1, Math.min(art.max, stack.quantity || 1))
  const alive = stack.quantity_remaining > 0
  const n = alive ? Math.max(1, Math.ceil((stack.quantity_remaining / (stack.quantity || 1)) * maxN)) : 1
  const s = n > 1 ? art.scale * 0.9 : art.scale
  return LAYOUTS[n].map(([x, y]) => ({ x: x * art.spread, y: y * art.spread, s }))
}

const units = computed(() => {
  const out = []
  for (const [fleet, side] of [[props.left, 'L'], [props.right, 'R']]) {
    for (const st of fleet?.ships || []) {
      const { x, y } = slotXY(side, st.position)
      out.push({
        key: `${fleet.id}:${st.id}`,
        side,
        x,
        y,
        stack: st,
        icons: clusterOf(st),
        dead: st.quantity_remaining <= 0,
        delay: `${-((st.position * 0.37 + (side === 'L' ? 0 : 0.8)) % 3).toFixed(2)}s`,
      })
    }
  }
  return out
})

const emptySlots = computed(() => {
  const out = []
  const total = props.formation.rows * props.formation.cols
  for (const [fleet, side] of [[props.left, 'L'], [props.right, 'R']]) {
    const used = new Set((fleet?.ships || []).map((s) => s.position))
    for (let pos = 0; pos < total; pos++) {
      if (!used.has(pos)) out.push({ key: `${side}${pos}`, side, ...slotXY(side, pos) })
    }
  }
  return out
})

// ---- unit animation flags (recoil / hit / dodge) ----------------------------
const flags = reactive({})
function flag(key, name, ms) {
  if (props.skipping) return
  const k = `${key}|${name}`
  flags[k] = false
  requestAnimationFrame(() => {
    flags[k] = true
    setTimeout(() => (flags[k] = false), ms / props.speed)
  })
}
function has(key, name) {
  return !!flags[`${key}|${name}`]
}

const shaking = ref(false)
let shakeTimer = null
function shake(ms = 380) {
  if (props.skipping) return
  shaking.value = false
  requestAnimationFrame(() => {
    shaking.value = true
    clearTimeout(shakeTimer)
    shakeTimer = setTimeout(() => (shaking.value = false), ms)
  })
}

// ---- effects loop -----------------------------------------------------------
const fx = ref([])
const clock = ref(performance.now())
let fxId = 0
let raf = null
function tick() {
  clock.value = performance.now()
  fx.value = fx.value.filter((e) => clock.value < e.start + e.dur)
  raf = fx.value.length ? requestAnimationFrame(tick) : null
}
function addFx(e) {
  if (props.skipping) return
  fx.value.push({
    ...e,
    id: ++fxId,
    start: performance.now() + (e.delay || 0) / props.speed,
    dur: e.dur / props.speed,
  })
  if (!raf) raf = requestAnimationFrame(tick)
}
function prog(e) {
  return Math.min(1, Math.max(0, (clock.value - e.start) / e.dur))
}
function live(e) {
  return clock.value >= e.start
}
function ease(t) {
  return 1 - (1 - t) * (1 - t)
}
function lerp(a, b, t) {
  return a + (b - a) * t
}
function bezier(e, t) {
  const u = 1 - t
  return {
    x: u * u * e.ax + 2 * u * t * e.cx + t * t * e.bx,
    y: u * u * e.ay + 2 * u * t * e.cy + t * t * e.by,
  }
}
function trail(e) {
  const t = prog(e)
  const pts = []
  for (let i = 0; i <= 6; i++) {
    const p = bezier(e, Math.max(0, t - 0.22 * (i / 6)))
    pts.push(`${p.x.toFixed(2)},${p.y.toFixed(2)}`)
  }
  return pts.join(' ')
}
function tracer(e) {
  const t = ease(prog(e))
  const t0 = Math.max(0, t - 0.12)
  return { x1: lerp(e.ax, e.bx, t0), y1: lerp(e.ay, e.by, t0), x2: lerp(e.ax, e.bx, t), y2: lerp(e.ay, e.by, t) }
}
function rand(seed) {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

// ---- public API ---------------------------------------------------------------
let lastTargets = []

/** Pick where a miss lands when the server names no stack: a front-most living stack. */
function fallbackTarget(fleetId) {
  const ships = (fleetBy(fleetId)?.ships || []).filter((s) => s.quantity_remaining > 0)
  if (!ships.length) return null
  const rowOf = (s) => Math.floor(s.position / props.formation.cols)
  const front = Math.min(...ships.map(rowOf))
  const row = ships.filter((s) => rowOf(s) === front)
  return row[Math.floor(Math.random() * row.length)].id
}

function fire({ fleetId, stackId, targetFleetId, targetStackIds = [], weapon, seed = 0 }) {
  const side = sideOf(fleetId)
  const dir = side === 'L' ? 1 : -1
  const o = unitXY(fleetId, stackId) || slotXY(side, 0)
  const ax = o.x + dir * 6
  const ay = o.y
  const ids = targetStackIds.length ? targetStackIds : [fallbackTarget(targetFleetId)].filter(Boolean)
  lastTargets = ids.map((id) => ({ key: `${targetFleetId}:${id}`, ...(unitXY(targetFleetId, id) || slotXY(sideOf(targetFleetId), 0)) }))
  if (!lastTargets.length) lastTargets = [{ key: null, ...slotXY(sideOf(targetFleetId), 0) }]

  flag(`${fleetId}:${stackId}`, 'recoil', 260)
  const color = side === 'L' ? '#7fe7ff' : '#ff7a9a'
  addFx({ kind: 'muzzle', x: ax, y: ay, color: weapon === 'laser' ? color : '#ffe3a0', dur: 220 })

  let travel = 300
  lastTargets.forEach((t, ti) => {
    const j = (k) => (rand(seed * 7 + ti * 3 + k) - 0.5) * 4
    const bx = t.x - dir * 3 + j(1)
    const by = t.y + j(2)
    if (weapon === 'laser') {
      addFx({ kind: 'laser', ax, ay, bx, by, color, dur: 460, delay: ti * 40 })
      travel = 210
    } else if (weapon === 'missile') {
      for (let m = 0; m < 2; m++) {
        const bend = (m === 0 ? -1 : 1) * (14 + rand(seed + m + ti) * 10)
        addFx({
          kind: 'missile',
          ax,
          ay: ay + (m === 0 ? -1.5 : 1.5),
          bx,
          by: by + j(3 + m) * 0.4,
          cx: (ax + bx) / 2,
          cy: (ay + by) / 2 + bend,
          dur: 680,
          delay: m * 90 + ti * 40,
        })
      }
      travel = 770
    } else {
      for (let i = 0; i < 5; i++) {
        addFx({ kind: 'bullet', ax, ay: ay + j(10 + i) * 0.3, bx: bx + j(20 + i) * 0.5, by: by + j(30 + i) * 0.6, dur: 260, delay: i * 45 + ti * 30 })
      }
      travel = 440
    }
  })
  return travel
}

function floatText(x, y, text, tone, delay = 0) {
  addFx({ kind: 'text', x, y: y - 11, text, tone, dur: 1150, delay })
}

function impact({ hit, hits = [], crit = false, damage = 0, kills = 0 }) {
  const main = lastTargets[0]
  if (!hit) {
    if (main) {
      if (main.key) flag(main.key, 'dodge', 420)
      floatText(main.x, main.y, 'Esquiva!', 'miss')
    }
    return
  }
  let anyHull = false
  hits.forEach((h, i) => {
    const t = lastTargets.find((lt) => lt.key?.endsWith(`:${h.stack_id}`)) || lastTargets[i] || main
    if (!t) return
    if (t.key) flag(t.key, 'hit', 320)
    if (h.shield_damage > 0) addFx({ kind: 'shield', x: t.x, y: t.y, dur: 480 })
    if (h.hull_damage > 0) {
      anyHull = true
      addFx({ kind: 'boom', x: t.x + (rand(i + damage) - 0.5) * 4, y: t.y + (rand(i * 3 + damage) - 0.5) * 5, r: 5, dur: 420 })
      addFx({ kind: 'sparks', x: t.x, y: t.y, parts: sparks(6, i + damage, 7), dur: 420 })
    }
    if (h.remaining === 0) {
      addFx({ kind: 'boom', x: t.x, y: t.y, r: 12, dur: 900, delay: 120 })
      addFx({ kind: 'ring', x: t.x, y: t.y, dur: 700, delay: 120 })
      addFx({ kind: 'debris', x: t.x, y: t.y, parts: sparks(12, h.stack_id + damage, 16), dur: 1100, delay: 120 })
      addFx({ kind: 'flash', dur: 260, delay: 120 })
      shake(450)
    }
  })
  if (main) {
    if (crit) {
      floatText(main.x, main.y - 4, 'CRÍTICO!', 'crit')
      addFx({ kind: 'flash', dur: 200 })
      shake()
    }
    floatText(main.x, main.y, `-${fmt(damage)}`, anyHull ? 'hull' : 'shield', crit ? 120 : 0)
    if (kills > 0) floatText(main.x, main.y + 5, `-${fmt(kills)} naves`, 'kill', 280)
  }
}

function shieldPulse(fleetIds) {
  for (const u of units.value) {
    const fid = u.key.split(':')[0]
    if (!u.dead && fleetIds.some((id) => String(id) === fid) && u.stack.shield_max > 0) {
      addFx({ kind: 'regen', x: u.x, y: u.y, dur: 600, delay: Math.random() * 150 })
    }
  }
}

function sparks(n, seed, dist) {
  return [...Array(n)].map((_, i) => ({
    a: rand(seed * 13 + i) * Math.PI * 2,
    d: dist * (0.4 + rand(seed * 7 + i * 5) * 0.6),
    s: 0.4 + rand(seed + i * 11) * 0.7,
  }))
}

defineExpose({ fire, impact, shieldPulse })

onUnmounted(() => {
  if (raf) cancelAnimationFrame(raf)
  clearTimeout(shakeTimer)
})

// ---- header helpers -----------------------------------------------------------
const nf = new Intl.NumberFormat('pt-BR')
function fmt(n) {
  return nf.format(Math.round(n || 0))
}
function pct(n, d) {
  return d > 0 ? Math.max(0, Math.min(100, (n / d) * 100)) : 0
}
function totals(f) {
  const ships = f?.ships || []
  const sum = (k) => ships.reduce((n, s) => n + (s[k] || 0), 0)
  return {
    ships: sum('quantity_remaining'),
    hull: pct(sum('hull_remaining'), sum('hull_max')),
    shield: pct(sum('shield_remaining'), sum('shield_max')),
  }
}
const leftT = computed(() => totals(props.left))
const rightT = computed(() => totals(props.right))
</script>

<template>
  <div class="scene">
    <div class="bg nebula"></div>
    <div class="bg stars s1"></div>
    <div class="bg stars s2"></div>
    <div class="bg stars s3"></div>

    <div class="hud">
      <div v-for="(f, i) in [left, right]" :key="i" class="hud-side" :class="i === 0 ? 'L' : 'R'">
        <template v-if="f">
          <div class="hud-name">{{ f.name }}</div>
          <div class="hud-bar"><i class="sh" :style="{ width: (i === 0 ? leftT : rightT).shield + '%' }"></i></div>
          <div class="hud-bar"><i class="hl" :style="{ width: (i === 0 ? leftT : rightT).hull + '%' }"></i></div>
          <div class="hud-sub">{{ fmt((i === 0 ? leftT : rightT).ships) }} naves</div>
        </template>
      </div>
      <div class="hud-mid">
        <span class="hud-round">Round {{ round }}</span>
        <span class="hud-vs">VS</span>
      </div>
    </div>

    <button class="close" title="Voltar ao mapa" @click="emit('close')">✕ Mapa</button>

    <svg class="stage" :class="{ shaking }" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="xMidYMid meet">
      <defs>
        <radialGradient id="dsBoom">
          <stop offset="0" stop-color="#fffbe6" />
          <stop offset="0.3" stop-color="#ffd27a" />
          <stop offset="0.65" stop-color="#ff7a3c" stop-opacity="0.8" />
          <stop offset="1" stop-color="#ff3c3c" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="dsShield">
          <stop offset="0.6" stop-color="#7fe7ff" stop-opacity="0" />
          <stop offset="0.92" stop-color="#7fe7ff" stop-opacity="0.35" />
          <stop offset="1" stop-color="#e6fbff" stop-opacity="0.9" />
        </radialGradient>
        <radialGradient id="dsEngineL">
          <stop offset="0" stop-color="#e6f8ff" />
          <stop offset="1" stop-color="#4fc3f7" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="dsEngineR">
          <stop offset="0" stop-color="#fff0e6" />
          <stop offset="1" stop-color="#ff6b6b" stop-opacity="0" />
        </radialGradient>
        <filter id="dsGlow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="0.7" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      <!-- centre line -->
      <line :x1="MID" y1="22" :x2="MID" :y2="H - 6" class="midline" />

      <!-- empty formation slots -->
      <g v-for="s in emptySlots" :key="s.key" :transform="`translate(${s.x},${s.y})`">
        <rect x="-7" y="-7" width="14" height="14" rx="2" class="slot-empty" :class="s.side" />
      </g>

      <!-- units -->
      <g
        v-for="u in units"
        :key="u.key"
        class="unit"
        :class="[u.side, { dead: u.dead }]"
        :transform="`translate(${u.x},${u.y})`"
      >
        <title>{{ u.stack.name }} — {{ CLASS_LABEL[u.stack.class] || u.stack.class }}, {{ weaponOf(u.stack.weapon_type).label }}</title>
        <ellipse rx="8.5" ry="2.2" cy="7.2" class="shadow" />
        <g class="bob" :style="{ animationDelay: u.delay }">
          <g class="fx-hit" :class="{ on: has(u.key, 'hit') }">
            <g class="fx-dodge" :class="{ on: has(u.key, 'dodge') }">
              <g :transform="u.side === 'R' ? 'scale(-1,1)' : ''">
                <g class="fx-recoil" :class="{ on: has(u.key, 'recoil') }">
                  <g v-for="(ic, i) in u.icons" :key="i" :transform="`translate(${ic.x},${ic.y}) scale(${ic.s})`">
                    <circle v-if="!u.dead" cx="-4.4" r="1.6" class="engine" :fill="`url(#dsEngine${u.side})`" :style="{ animationDelay: `${i * 0.13}s` }" />
                    <path :d="shipPath(u.stack.class)" class="hull" />
                    <path d="M1.2 -0.5 L2.6 0 L1.2 0.5 Z" class="cockpit" />
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>
        <g transform="translate(-7, 8.6)">
          <rect width="14" height="1" rx="0.5" class="bar-bg" />
          <rect :width="14 * pct(u.stack.shield_remaining, u.stack.shield_max) / 100" height="1" rx="0.5" class="bar-sh" />
          <rect y="1.35" width="14" height="1" rx="0.5" class="bar-bg" />
          <rect y="1.35" :width="14 * pct(u.stack.hull_remaining, u.stack.hull_max) / 100" height="1" rx="0.5" class="bar-hl" />
        </g>
        <text y="13.6" class="qty">{{ fmt(u.stack.quantity_remaining) }}</text>
      </g>

      <!-- effects -->
      <g style="pointer-events: none">
        <template v-for="e in fx" :key="e.id">
          <template v-if="live(e)">
            <g v-if="e.kind === 'laser'" :opacity="prog(e) < 0.55 ? 1 : (1 - prog(e)) / 0.45">
              <line :x1="e.ax" :y1="e.ay" :x2="e.bx" :y2="e.by" :stroke="e.color" :stroke-width="3.2 * (1 - prog(e) * 0.6)" opacity="0.22" stroke-linecap="round" />
              <line :x1="e.ax" :y1="e.ay" :x2="e.bx" :y2="e.by" :stroke="e.color" :stroke-width="1.3 * (1 - prog(e) * 0.5)" opacity="0.7" stroke-linecap="round" />
              <line :x1="e.ax" :y1="e.ay" :x2="e.bx" :y2="e.by" stroke="#fff" stroke-width="0.45" stroke-linecap="round" />
              <circle :cx="e.bx" :cy="e.by" :r="2.2 + prog(e) * 1.5" :fill="e.color" opacity="0.55" filter="url(#dsGlow)" />
            </g>
            <line
              v-else-if="e.kind === 'bullet'"
              v-bind="tracer(e)"
              stroke="#ffe7a8"
              stroke-width="0.7"
              stroke-linecap="round"
              filter="url(#dsGlow)"
            />
            <g v-else-if="e.kind === 'missile'">
              <polyline :points="trail(e)" fill="none" stroke="#c9d3e6" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" opacity="0.35" />
              <polyline :points="trail(e)" fill="none" stroke="#ffb347" stroke-width="0.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.8" />
              <circle :cx="bezier(e, prog(e)).x" :cy="bezier(e, prog(e)).y" r="0.9" fill="#fff4cf" filter="url(#dsGlow)" />
            </g>
            <circle v-else-if="e.kind === 'muzzle'" :cx="e.x" :cy="e.y" :r="1 + prog(e) * 2.6" :fill="e.color" :opacity="1 - prog(e)" filter="url(#dsGlow)" />
            <circle v-else-if="e.kind === 'boom'" :cx="e.x" :cy="e.y" :r="e.r * (0.25 + ease(prog(e)) * 0.85)" fill="url(#dsBoom)" :opacity="1 - prog(e) * prog(e)" />
            <circle v-else-if="e.kind === 'ring'" :cx="e.x" :cy="e.y" :r="2 + ease(prog(e)) * 16" fill="none" stroke="#ffd27a" :stroke-width="1.2 * (1 - prog(e))" :opacity="1 - prog(e)" />
            <g v-else-if="e.kind === 'sparks' || e.kind === 'debris'" :opacity="1 - prog(e)">
              <circle
                v-for="(pt, i) in e.parts"
                :key="i"
                :cx="e.x + Math.cos(pt.a) * pt.d * ease(prog(e))"
                :cy="e.y + Math.sin(pt.a) * pt.d * ease(prog(e))"
                :r="(e.kind === 'debris' ? pt.s * 0.9 : pt.s * 0.45)"
                :fill="e.kind === 'debris' ? (i % 3 ? '#ffb347' : '#8892a6') : '#fff1c4'"
              />
            </g>
            <ellipse v-else-if="e.kind === 'shield'" :cx="e.x" :cy="e.y" :rx="9.5 + prog(e) * 1.5" :ry="10 + prog(e) * 1.5" fill="url(#dsShield)" :opacity="1 - prog(e)" />
            <ellipse v-else-if="e.kind === 'regen'" :cx="e.x" :cy="e.y" rx="9" ry="9.5" fill="url(#dsShield)" :opacity="Math.sin(prog(e) * Math.PI) * 0.6" />
            <rect v-else-if="e.kind === 'flash'" x="0" y="0" :width="W" :height="H" fill="#fff" :opacity="(1 - prog(e)) * 0.22" />
            <text
              v-else-if="e.kind === 'text'"
              :x="e.x"
              :y="e.y - ease(prog(e)) * 9"
              :opacity="prog(e) < 0.7 ? 1 : (1 - prog(e)) / 0.3"
              :font-size="e.tone === 'crit' ? 5.2 : 4"
              class="ftext"
              :class="e.tone"
            >{{ e.text }}</text>
          </template>
        </template>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.scene {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: #04070d;
  z-index: 2;
}
.bg { position: absolute; inset: -10%; pointer-events: none; }
.nebula {
  background:
    radial-gradient(ellipse 45% 55% at 18% 55%, rgba(40, 110, 190, 0.28), transparent 70%),
    radial-gradient(ellipse 45% 55% at 82% 50%, rgba(170, 50, 70, 0.24), transparent 70%),
    radial-gradient(ellipse 30% 25% at 50% 15%, rgba(110, 80, 170, 0.18), transparent 70%);
}
.stars {
  background-repeat: repeat;
  animation: drift linear infinite;
}
.s1 {
  background-image:
    radial-gradient(1px 1px at 20px 30px, #fff, transparent),
    radial-gradient(1px 1px at 120px 80px, #cfe0ff, transparent),
    radial-gradient(1px 1px at 60px 150px, #fff, transparent),
    radial-gradient(1px 1px at 170px 120px, #ffe8d0, transparent);
  background-size: 200px 200px;
  opacity: 0.35;
  animation-duration: 120s;
}
.s2 {
  background-image:
    radial-gradient(1.4px 1.4px at 40px 60px, #fff, transparent),
    radial-gradient(1.4px 1.4px at 210px 170px, #cfe0ff, transparent),
    radial-gradient(1.2px 1.2px at 140px 250px, #fff, transparent);
  background-size: 280px 280px;
  opacity: 0.5;
  animation-duration: 70s;
}
.s3 {
  background-image:
    radial-gradient(2px 2px at 100px 90px, #fff, transparent),
    radial-gradient(1.8px 1.8px at 330px 260px, #dfe9ff, transparent);
  background-size: 420px 420px;
  opacity: 0.6;
  animation-duration: 40s;
}
@keyframes drift {
  from { background-position: 0 0; }
  to { background-position: -840px 0; }
}

.stage { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.stage.shaking { animation: shake 0.38s; }
@keyframes shake {
  15% { transform: translate(-1.2%, 0.6%); }
  35% { transform: translate(1%, -0.8%); }
  55% { transform: translate(-0.8%, -0.4%); }
  75% { transform: translate(0.6%, 0.6%); }
}

.midline { stroke: rgba(200, 220, 255, 0.07); stroke-width: 0.4; stroke-dasharray: 2 3; }
.slot-empty { fill: none; stroke-width: 0.3; stroke-dasharray: 1 1.2; }
.slot-empty.L { stroke: rgba(79, 195, 247, 0.18); }
.slot-empty.R { stroke: rgba(255, 107, 107, 0.18); }

.unit { transition: opacity 0.6s; }
.unit.dead { opacity: 0.22; }
.unit.dead .hull { fill: #4a5162 !important; stroke: #2a2f3a !important; }
.shadow { fill: rgba(0, 0, 0, 0.35); }
.unit.L .hull { fill: #bfe9ff; stroke: #2a7fd8; stroke-width: 0.4; }
.unit.R .hull { fill: #ffd0c8; stroke: #c0392b; stroke-width: 0.4; }
.unit.L .cockpit { fill: #2a7fd8; }
.unit.R .cockpit { fill: #c0392b; }
.engine { animation: flicker 0.35s ease-in-out infinite alternate; }
@keyframes flicker {
  from { opacity: 0.55; }
  to { opacity: 1; }
}
.bob { animation: bob 3s ease-in-out infinite; }
.unit.dead .bob { animation: none; }
@keyframes bob {
  50% { transform: translateY(-0.9px); }
}
.fx-recoil.on { animation: recoil 0.26s ease-out; }
@keyframes recoil {
  30% { transform: translateX(-1.8px); }
}
.fx-hit.on { animation: hit 0.32s; }
@keyframes hit {
  20% { transform: translate(1.2px, -0.4px); }
  45% { transform: translate(-1px, 0.5px); }
  70% { transform: translate(0.6px, 0); }
}
.fx-dodge.on { animation: dodge 0.42s ease-in-out; }
@keyframes dodge {
  40% { transform: translateY(-3px); }
}

.bar-bg { fill: rgba(255, 255, 255, 0.12); }
.bar-sh { fill: #7fe7ff; transition: width 0.25s; }
.bar-hl { fill: #5dd68a; transition: width 0.25s; }
.qty {
  font-size: 2.6px;
  font-weight: 700;
  text-anchor: middle;
  fill: #dfe9ff;
  paint-order: stroke;
  stroke: #04070d;
  stroke-width: 0.6px;
}
.ftext {
  text-anchor: middle;
  font-weight: 800;
  paint-order: stroke;
  stroke: #04070d;
  stroke-width: 0.8px;
}
.ftext.hull { fill: #ff7a6a; }
.ftext.shield { fill: #7fe7ff; }
.ftext.miss { fill: #b9c8e6; font-style: italic; }
.ftext.crit { fill: #ffd54a; }
.ftext.kill { fill: #ffb347; }

/* HUD */
.hud {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: start;
  gap: 0.6rem;
  padding: 0.55rem 0.7rem;
  background: linear-gradient(180deg, rgba(4, 7, 13, 0.85), transparent);
  z-index: 3;
  pointer-events: none;
}
.hud-side { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.hud-side.R { align-items: flex-end; grid-column: 3; grid-row: 1; }
.hud-mid { grid-column: 2; grid-row: 1; display: flex; flex-direction: column; align-items: center; }
.hud-name { font-weight: 800; font-size: 0.85rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.hud-side.L .hud-name { color: #7fd0ff; }
.hud-side.R .hud-name { color: #ff9c8a; }
.hud-bar { width: min(170px, 100%); height: 5px; border-radius: 3px; background: rgba(255, 255, 255, 0.1); overflow: hidden; }
.hud-side.R .hud-bar { transform: scaleX(-1); }
.hud-bar i { display: block; height: 100%; transition: width 0.3s; }
.hud-bar .sh { background: #7fe7ff; }
.hud-bar .hl { background: #5dd68a; }
.hud-sub { font-size: 0.7rem; color: #9fb0cf; }
.hud-round { font-size: 0.62rem; text-transform: uppercase; letter-spacing: 0.12em; color: #8ea3c4; }
.hud-vs { font-size: 1.3rem; font-weight: 900; letter-spacing: 0.08em; color: #eaf2ff; text-shadow: 0 0 12px rgba(160, 190, 255, 0.5); }

.close {
  position: absolute;
  right: 0.6rem;
  bottom: 0.6rem;
  z-index: 3;
  padding: 0.3rem 0.65rem;
  border-radius: 7px;
  border: 1px solid rgba(120, 160, 220, 0.3);
  background: rgba(6, 10, 18, 0.7);
  color: #cfe0ff;
  font-size: 0.75rem;
  cursor: pointer;
}
.close:hover { border-color: rgba(120, 160, 220, 0.6); }
</style>
