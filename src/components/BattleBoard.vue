<script setup>
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useBattleStore } from '../stores/battle'
import BattleDuelScene from './BattleDuelScene.vue'
import { CLASS_LABEL, shipPath, weaponOf } from './battleArt'

/**
 * Live battle viewer.
 *
 * Left: the battlefield grid with every fleet (ship sprites by class, hull and
 * shield bars). Right: the "Confronto" panel with both formations (front /
 * middle / back rows) of the current exchange, and the combat log.
 *
 * The server resolves a whole round per /step and returns its events. The
 * viewer keeps a local copy of the battle state and replays the events one by
 * one — moving fleets, firing weapon-specific projectiles, popping damage
 * numbers and explosions — then re-syncs with the authoritative snapshot.
 */
const emit = defineEmits(['exit'])

const battle = useBattleStore()
const b = computed(() => battle.battle)

// ---- local view state (animated copy of the snapshot) --------------------
const view = ref(null)
function syncView() {
  view.value = b.value ? JSON.parse(JSON.stringify(b.value)) : null
}

const fleets = computed(() => view.value?.fleets || [])
const map = computed(() => view.value?.map || { width: 200, height: 200 })
const formation = computed(() => view.value?.formation || { rows: 3, cols: 4 })
const displayRound = ref(0)

function fleetById(id) {
  return fleets.value.find((f) => f.id === id)
}
function stackById(fleet, id) {
  return fleet?.ships?.find((s) => s.id === id)
}

// ---- playback control ----------------------------------------------------
const auto = ref(false)
const playing = ref(false)
const speed = ref(1)
const skipping = ref(false)
let cancelled = false

const SPEEDS = [1, 2, 4]
function cycleSpeed() {
  speed.value = SPEEDS[(SPEEDS.indexOf(speed.value) + 1) % SPEEDS.length]
}

function sleep(ms) {
  if (skipping.value || cancelled) return Promise.resolve()
  return new Promise((r) => setTimeout(r, ms / speed.value))
}

// ---- effects (projectiles, explosions, floating text) --------------------
const fx = ref([])
const clock = ref(performance.now())
let fxId = 0
let raf = null

function tickFx() {
  clock.value = performance.now()
  fx.value = fx.value.filter((e) => clock.value < e.start + e.dur)
  raf = fx.value.length ? requestAnimationFrame(tickFx) : null
}
function addFx(e) {
  if (skipping.value || cancelled) return
  const dur = e.dur / speed.value
  fx.value.push({ ...e, id: ++fxId, start: performance.now() + (e.delay || 0) / speed.value, dur })
  if (!raf) raf = requestAnimationFrame(tickFx)
}
function progress(e) {
  return Math.min(1, Math.max(0, (clock.value - e.start) / e.dur))
}
function started(e) {
  return clock.value >= e.start
}

const CELL = 10
function center(f) {
  return { x: f.x + CELL / 2, y: f.y + CELL / 2 }
}
// Camera: frame the area the fleets have occupied (grows, never shrinks
// mid-battle so it doesn't jitter), square, with a minimum span.
const seen = ref(null) // { minX, minY, maxX, maxY } in map units
watch(
  fleets,
  (list) => {
    for (const f of list) {
      const box = seen.value
      const fx0 = f.x, fy0 = f.y, fx1 = f.x + CELL, fy1 = f.y + CELL
      seen.value = box
        ? { minX: Math.min(box.minX, fx0), minY: Math.min(box.minY, fy0), maxX: Math.max(box.maxX, fx1), maxY: Math.max(box.maxY, fy1) }
        : { minX: fx0, minY: fy0, maxX: fx1, maxY: fy1 }
    }
  },
  { deep: true, immediate: true },
)

const camera = computed(() => {
  const W = map.value.width
  const H = map.value.height
  const box = seen.value || { minX: 0, minY: 0, maxX: W, maxY: H }
  const pad = 22
  let span = Math.max(box.maxX - box.minX, box.maxY - box.minY) + pad * 2
  span = Math.max(90, Math.min(span, Math.max(W, H) + 24))
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  // Keep the view inside the map (plus a small margin) when possible.
  const clampAxis = (c, size) => {
    const lo = -30, hi = size + 30
    if (hi - lo <= span) return (lo + hi) / 2 - span / 2
    return Math.min(Math.max(c - span / 2, lo), hi - span)
  }
  return { x: clampAxis(cx, W), y: clampAxis(cy, H) - 2, w: span, h: span }
})

// Glyph scale: fleets stay a readable share of the framed area.
const g = computed(() => Math.min(3.5, Math.max(0.8, camera.value.w / 110)))

function lerp(a, b, t) {
  return a + (b - a) * t
}
function missilePoint(e, t) {
  // Quadratic bezier arcing away from the straight line.
  const { ax, ay, bx, by, cx, cy } = e
  const u = 1 - t
  return { x: u * u * ax + 2 * u * t * cx + t * t * bx, y: u * u * ay + 2 * u * t * cy + t * t * by }
}

function spawnProjectile(actor, target, weapon, seed) {
  const a = center(actor)
  const t = center(target)
  const jitter = ((seed * 37) % 7) - 3
  const w = weaponOf(weapon)
  const base = { ax: a.x, ay: a.y, bx: t.x + jitter * 0.4, by: t.y + jitter * 0.3, dur: w.dur }
  if (weapon === 'missile') {
    const mx = (a.x + t.x) / 2
    const my = (a.y + t.y) / 2
    const dx = t.x - a.x
    const dy = t.y - a.y
    const len = Math.hypot(dx, dy) || 1
    const bend = (jitter >= 0 ? 1 : -1) * Math.min(30, len * 0.35)
    addFx({ kind: 'missile', ...base, cx: mx - (dy / len) * bend, cy: my + (dx / len) * bend })
  } else if (weapon === 'laser') {
    addFx({ kind: 'laser', ...base, color: actor.side === 'player' ? '#7fe7ff' : '#ff7a9a' })
  } else {
    for (let i = 0; i < 4; i++) addFx({ kind: 'bullet', ...base, delay: i * 55, dur: w.dur * 0.75 })
  }
  return w.dur
}

function floatText(f, text, kind, delay = 0) {
  const c = center(f)
  addFx({ kind: 'text', x: c.x, y: c.y - 11.5 * g.value, text, tone: kind, dur: 1100, delay })
}

// ---- focus panel (current exchange) --------------------------------------
const focus = ref(null) // { attackerId, targetId, firingStackId, hitStackIds: [] }
const inspectId = ref(null)

const panelLeft = computed(() => {
  if (focus.value) return fleetById(focus.value.attackerId)
  if (inspectId.value) return fleetById(inspectId.value)
  return fleets.value.find((f) => f.side === 'player')
})
const panelRight = computed(() => {
  if (focus.value) return fleetById(focus.value.targetId)
  const left = panelLeft.value
  return fleets.value.find((f) => f.side !== left?.side && f.alive) || fleets.value.find((f) => f.side !== left?.side)
})

/** Formation as columns of cells: rows ordered so the front faces the centre. */
function formationColumns(fleet, mirrored) {
  const { rows, cols } = formation.value
  const order = [...Array(rows).keys()] // 0 = front
  const rowsOut = mirrored ? order : [...order].reverse()
  return rowsOut.map((r) => ({
    row: r,
    label: r === 0 ? 'Frente' : r === rows - 1 ? 'Retaguarda' : 'Meio',
    cells: [...Array(cols).keys()].map((c) => {
      const pos = r * cols + c
      return { pos, stack: fleet?.ships?.find((s) => s.position === pos) || null }
    }),
  }))
}

function pct(n, d) {
  return d > 0 ? Math.max(0, Math.min(100, (n / d) * 100)) : 0
}
function fleetHull(f) {
  const max = f.ships.reduce((n, s) => n + (s.hull_max || 0), 0)
  const cur = f.ships.reduce((n, s) => n + (s.hull_remaining || 0), 0)
  return pct(cur, max)
}
function fleetShield(f) {
  const max = f.ships.reduce((n, s) => n + (s.shield_max || 0), 0)
  const cur = f.ships.reduce((n, s) => n + (s.shield_remaining || 0), 0)
  return pct(cur, max)
}
function shipsLeft(f) {
  return f.ships.reduce((n, s) => n + (s.quantity_remaining || 0), 0)
}

/** Up to three sprites for the fleet's most numerous classes. */
function fleetSprites(f) {
  const byClass = {}
  for (const s of f.ships) {
    if (s.quantity_remaining > 0) byClass[s.class] = (byClass[s.class] || 0) + s.quantity_remaining
  }
  const classes = Object.entries(byClass)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c)
  if (!classes.length && f.ships[0]) classes.push(f.ships[0].class)
  const slots = [
    [{ x: 0, y: 0, s: 1 }],
    [{ x: -1.8, y: -1.6, s: 0.85 }, { x: 1.4, y: 1.6, s: 0.85 }],
    [{ x: 1.6, y: 0, s: 0.9 }, { x: -2, y: -2.2, s: 0.7 }, { x: -2, y: 2.2, s: 0.7 }],
  ][classes.length - 1] || []
  return classes.map((c, i) => ({ cls: c, ...slots[i] }))
}

// ---- duel scene (face-to-face view of the current exchange) ---------------
// While on, every attack opens the duel scene over the map with the player's
// fleet on the left; movement goes back to the map so it stays visible.
const duelMode = ref(localStorage.getItem('battle.duelScene') !== 'off')
const duel = ref(null) // { leftId, rightId }
const duelRef = ref(null)
const duelLeft = computed(() => (duel.value ? fleetById(duel.value.leftId) : null))
const duelRight = computed(() => (duel.value ? fleetById(duel.value.rightId) : null))

function toggleDuelMode() {
  duelMode.value = !duelMode.value
  localStorage.setItem('battle.duelScene', duelMode.value ? 'on' : 'off')
  if (!duelMode.value) duel.value = null
}

/** Show the duel for this pair (waiting for the transition); returns the scene or null. */
async function openDuel(actor, target) {
  if (!duelMode.value) return null
  const player = actor.side === 'player' ? actor : target.side === 'player' ? target : actor
  const other = player === actor ? target : actor
  const cur = duel.value
  if (!cur || cur.leftId !== player.id || cur.rightId !== other.id) {
    duel.value = { leftId: player.id, rightId: other.id }
    await nextTick()
    await sleep(cur ? 250 : 450)
  }
  return duelRef.value
}

async function closeDuel(wait = 0) {
  if (!duel.value) return
  duel.value = null
  await sleep(wait)
}

// ---- combat log ------------------------------------------------------------
const log = ref([])
const nf = new Intl.NumberFormat('pt-BR')
function fmt(n) {
  return nf.format(Math.round(n || 0))
}
function pushLog(entry) {
  log.value.unshift({ id: ++fxId, ...entry })
  log.value = log.value.slice(0, 60)
}

// ---- event playback --------------------------------------------------------
async function playEvent(ev) {
  const actor = fleetById(ev.actor_fleet_id)
  const target = fleetById(ev.target_fleet_id)
  const p = ev.payload || {}

  switch (ev.type) {
    case 'round_start':
      displayRound.value = ev.round
      pushLog({ kind: 'round', text: `Round ${ev.round}` })
      await sleep(250)
      break

    case 'shield_regen':
      for (const s of p.stacks || []) {
        const f = fleetById(s.fleet_id)
        const st = stackById(f, s.stack_id)
        if (st) st.shield_remaining = s.shield_remaining
      }
      for (const fid of new Set((p.stacks || []).map((s) => s.fleet_id))) {
        const f = fleetById(fid)
        if (f) floatText(f, '+escudo', 'shield')
      }
      duelRef.value?.shieldPulse([...new Set((p.stacks || []).map((s) => s.fleet_id))])
      await sleep(250)
      break

    case 'move':
      if (!actor) break
      if (p.stranded) {
        floatText(actor, 'sem energia', 'miss')
        pushLog({ kind: 'warn', text: `${actor.name} está sem energia e não age.` })
        await sleep(300)
        break
      }
      await closeDuel(350)
      actor.x = p.to.x
      actor.y = p.to.y
      pushLog({ kind: 'move', side: actor.side, text: `${actor.name} avança${target ? ` em direção a ${target.name}` : ''}.` })
      await sleep(520)
      break

    case 'attack': {
      if (!actor || !target) break
      focus.value = {
        attackerId: actor.id,
        targetId: target.id,
        firingStackId: p.attacker_stack_id,
        hitStackIds: (p.hits || []).map((h) => h.stack_id),
      }
      const w = weaponOf(p.weapon_type)
      const scene = await openDuel(actor, target)
      const travel = scene
        ? scene.fire({
            fleetId: actor.id,
            stackId: p.attacker_stack_id,
            targetFleetId: target.id,
            targetStackIds: (p.hits || []).map((h) => h.stack_id),
            weapon: p.weapon_type,
            seed: ev.sequence,
          })
        : spawnProjectile(actor, target, p.weapon_type, ev.sequence)
      await sleep(travel)
      // The player may have closed the scene mid-flight.
      const sceneNow = duel.value ? duelRef.value : null

      if (!p.hit) {
        if (sceneNow) sceneNow.impact({ hit: false })
        else floatText(target, 'Esquiva!', 'miss')
        pushLog({
          kind: 'miss',
          side: actor.side,
          text: `${actor.name} · ${p.attacker_name} (${w.label}) erra ${target.name} — chance ${p.hit_chance}%.`,
        })
        await sleep(260)
        break
      }

      let shieldDmg = 0
      let hullDmg = 0
      for (const h of p.hits || []) {
        const st = stackById(target, h.stack_id)
        if (st) {
          st.quantity_remaining = h.remaining
          st.shield_remaining = h.shield_remaining
          st.hull_remaining = h.hull_remaining
        }
        shieldDmg += h.shield_damage
        hullDmg += h.hull_damage
      }
      target.alive = target.ships.some((s) => s.quantity_remaining > 0)

      const c = center(target)
      if (sceneNow) {
        sceneNow.impact({ hit: true, hits: p.hits || [], crit: p.crit, damage: p.damage, kills: p.kills })
      } else {
        if (shieldDmg > 0) addFx({ kind: 'shieldhit', x: c.x, y: c.y, dur: 450 })
        addFx({ kind: 'boom', x: c.x, y: c.y, big: p.kills > 0 || p.crit, dur: p.kills > 0 ? 700 : 450 })
        if (p.crit) floatText(target, 'CRÍTICO!', 'crit')
        floatText(target, `-${fmt(p.damage)}`, hullDmg > 0 ? 'hull' : 'shield', p.crit ? 120 : 0)
        if (p.kills > 0) floatText(target, `💥 ${fmt(p.kills)}`, 'kill', 260)
      }

      const parts = []
      if (shieldDmg) parts.push(`escudo ${fmt(shieldDmg)}`)
      if (hullDmg) parts.push(`casco ${fmt(hullDmg)}`)
      pushLog({
        kind: p.crit ? 'crit' : 'hit',
        side: actor.side,
        text:
          `${actor.name} · ${p.attacker_name} (${w.label}) → ${target.name}: ${fmt(p.damage)} de dano` +
          (parts.length ? ` (${parts.join(', ')})` : '') +
          (p.kills ? `, ${fmt(p.kills)} nave(s) destruída(s)` : '') +
          (p.crit ? ' — CRÍTICO' : '') +
          '.',
      })
      if (!target.alive) {
        pushLog({ kind: 'dead', side: target.side, text: `${target.name} foi destruída!` })
        if (!sceneNow) addFx({ kind: 'boom', x: c.x, y: c.y, big: true, dur: 1000, delay: 150 })
      }
      await sleep(sceneNow ? 420 : 320)
      break
    }

    case 'energy':
      if (actor) actor.energy = p.energy
      break

    case 'battle_end':
      await sleep(700)
      await closeDuel()
      focus.value = null
      pushLog({ kind: 'end', text: `Fim da batalha: ${statusText(p.status)}.` })
      break
  }
}

// Callers set `playing` before requesting the step, so the snapshot watcher
// doesn't jump the view to the end of the round before it is animated.
async function playEvents(events) {
  try {
    for (const ev of events || []) {
      if (cancelled) return
      await playEvent(ev)
    }
  } finally {
    playing.value = false
    skipping.value = false
    focus.value = null
    syncView() // re-sync with the authoritative snapshot
    displayRound.value = b.value?.current_round || 0
  }
}

async function stepOnce() {
  if (battle.stepping || playing.value || b.value?.is_over) return
  playing.value = true
  const events = await battle.step()
  await playEvents(events || [])
}

async function toggleAuto() {
  auto.value = !auto.value
  while (auto.value && !b.value?.is_over && !cancelled) {
    await stepOnce()
    await sleep(300)
  }
  auto.value = false
}

function skip() {
  if (playing.value) skipping.value = true
}

async function claim() {
  await battle.claim()
}

async function abandon() {
  if (!confirm('Abandonar a investigação? Isso conta como derrota e as frotas voltam à base.')) return
  auto.value = false
  await battle.abandon()
  syncView()
}

onUnmounted(() => {
  cancelled = true
  auto.value = false
  if (raf) cancelAnimationFrame(raf)
})

function statusText(s) {
  switch (s) {
    case 'won': return 'Vitória!'
    case 'lost': return 'Derrota'
    case 'expired': return 'Expirou (sem vencedor)'
    case 'abandoned': return 'Abandonada'
    default: return 'Em andamento'
  }
}

const sideTotals = computed(() => {
  const out = { player: 0, enemy: 0 }
  for (const f of fleets.value) out[f.side === 'player' ? 'player' : 'enemy'] += shipsLeft(f)
  return out
})

const showResult = computed(() => b.value?.is_over && !playing.value)

// Watchers go last: their immediate runs touch state declared above.
watch(
  () => b.value?.id,
  () => {
    syncView()
    log.value = []
    focus.value = null
    seen.value = null
    duel.value = null
  },
  { immediate: true },
)
// Snapshot changes outside a playback (claim, abandon, reopen) re-sync at once.
watch(
  () => b.value,
  () => {
    if (!playing.value) syncView()
  },
)
watch(
  () => b.value?.current_round,
  (r) => {
    if (!playing.value) displayRound.value = r || 0
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="b && view" class="battle">
    <!-- top bar -->
    <div class="topbar">
      <div class="round">
        <span class="round-label">Round</span>
        <strong>{{ displayRound }}</strong><span class="muted">/ {{ b.max_rounds }}</span>
      </div>
      <div class="vs">
        <div class="side player">
          <span class="dot"></span> Você <strong>{{ fmt(sideTotals.player) }}</strong> naves
        </div>
        <span class="vs-x">VS</span>
        <div class="side enemy">
          <strong>{{ fmt(sideTotals.enemy) }}</strong> naves Inimigo <span class="dot"></span>
        </div>
      </div>
      <div class="status" :class="b.status">{{ statusText(b.status) }}</div>
    </div>

    <!-- controls -->
    <div class="controls">
      <template v-if="!b.is_over">
        <button class="btn" :disabled="battle.stepping || playing || auto" @click="stepOnce">Avançar round</button>
        <button class="btn ghost" @click="toggleAuto">{{ auto ? '⏸ Pausar' : '▶ Auto' }}</button>
        <button class="btn ghost" title="Velocidade da animação" @click="cycleSpeed">{{ speed }}×</button>
        <button class="btn ghost" :disabled="!playing" @click="skip">⏭ Pular animação</button>
        <button
          class="btn ghost"
          :class="{ on: duelMode }"
          title="Mostrar cada confronto com as frotas frente a frente"
          @click="toggleDuelMode"
        >🎬 Duelo: {{ duelMode ? 'on' : 'off' }}</button>
        <button class="btn danger" @click="abandon">Abandonar</button>
      </template>
      <template v-else>
        <button v-if="b.status === 'won' && !b.rewards_claimed" class="btn reward" @click="claim">Resgatar recompensas</button>
        <button class="btn" @click="emit('exit')">Voltar à base</button>
      </template>
    </div>

    <div v-if="battle.rewards" class="rewards">
      <strong>Recompensas:</strong>
      <span v-if="battle.rewards.exp">+{{ battle.rewards.exp }} exp por comandante.</span>
      <span v-if="battle.rewards.items?.length">
        Itens: {{ battle.rewards.items.map((i) => `${i.quantity}x ${i.name}`).join(', ') }}.
      </span>
      <span v-else class="muted">Nenhum item (verifique se há espaço no Forte Protetor).</span>
      <div v-if="battle.rewards.commanders?.length" class="muted">
        <span v-for="c in battle.rewards.commanders" :key="c.id">
          {{ c.name }}{{ c.levels ? ` subiu ${c.levels} nível(is)` : '' }}.
        </span>
      </div>
    </div>
    <p v-if="battle.error" class="error">{{ battle.error }}</p>
    <div class="main">
      <!-- battlefield -->
      <div class="field">
        <svg
          class="field-svg"
          :viewBox="`${camera.x} ${camera.y} ${camera.w} ${camera.h}`"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <radialGradient id="bbSpace" cx="50%" cy="45%" r="75%">
              <stop offset="0" stop-color="#13213a" />
              <stop offset="1" stop-color="#060a12" />
            </radialGradient>
            <pattern id="bbGrid" :width="CELL" :height="CELL" patternUnits="userSpaceOnUse">
              <path :d="`M ${CELL} 0 L 0 0 0 ${CELL}`" fill="none" stroke="rgba(120,160,220,0.10)" stroke-width="0.3" />
            </pattern>
            <radialGradient id="bbBoom">
              <stop offset="0" stop-color="#fff6d0" />
              <stop offset="0.35" stop-color="#ffb347" />
              <stop offset="1" stop-color="#ff5a3c" stop-opacity="0" />
            </radialGradient>
            <filter id="bbGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="0.8" result="b" />
              <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>

          <rect :x="camera.x" :y="camera.y" :width="camera.w" :height="camera.h" fill="url(#bbSpace)" />
          <g opacity="0.55">
            <circle v-for="i in 40" :key="'st' + i" :cx="(i * 73) % map.width" :cy="(i * 131) % map.height" :r="i % 5 === 0 ? 0.5 : 0.25" fill="#dfe9ff" />
          </g>
          <rect x="0" y="0" :width="map.width" :height="map.height" fill="url(#bbGrid)" stroke="rgba(120,160,220,0.25)" stroke-width="0.4" rx="1" />

          <!-- fleets -->
          <g
            v-for="f in fleets"
            :key="f.id"
            class="fleet"
            :class="[f.side, { dead: !f.alive, active: focus && (focus.attackerId === f.id || focus.targetId === f.id) }]"
            :style="{ transform: `translate(${center(f).x}px, ${center(f).y}px)` }"
            @click="inspectId = f.id"
          >
            <g :transform="`scale(${g})`">
              <circle r="6.2" class="fleet-base" />
              <circle r="6.2" class="fleet-ring" />
              <g :transform="f.side === 'enemy' ? 'scale(-1,1)' : ''">
                <path
                  v-for="(sp, i) in fleetSprites(f)"
                  :key="i"
                  :d="shipPath(sp.cls)"
                  :transform="`translate(${sp.x},${sp.y}) scale(${sp.s * 0.72})`"
                  class="ship"
                />
              </g>
              <text y="-8" class="fleet-name">{{ f.name }}</text>
              <g transform="translate(-6, 7.4)">
                <rect width="12" height="1.1" rx="0.5" class="bar-bg" />
                <rect :width="12 * fleetShield(f) / 100" height="1.1" rx="0.5" class="bar-shield" />
                <rect y="1.5" width="12" height="1.1" rx="0.5" class="bar-bg" />
                <rect y="1.5" :width="12 * fleetHull(f) / 100" height="1.1" rx="0.5" class="bar-hull" />
              </g>
              <text y="12.6" class="fleet-count">{{ fmt(shipsLeft(f)) }}</text>
              <path v-if="!f.alive" d="M-4 -4 L4 4 M4 -4 L-4 4" class="wreck" />
            </g>
          </g>

          <!-- effects -->
          <g class="fx" style="pointer-events: none">
            <template v-for="e in fx" :key="e.id">
              <template v-if="started(e)">
                <circle
                  v-if="e.kind === 'bullet'"
                  :cx="lerp(e.ax, e.bx, progress(e))"
                  :cy="lerp(e.ay, e.by, progress(e))"
                  :r="0.7 * g"
                  fill="#ffe7a8"
                  filter="url(#bbGlow)"
                />
                <g v-else-if="e.kind === 'laser'" :opacity="1 - progress(e) * 0.7">
                  <line :x1="e.ax" :y1="e.ay" :x2="e.bx" :y2="e.by" :stroke="e.color" :stroke-width="2.4 * g" opacity="0.25" />
                  <line :x1="e.ax" :y1="e.ay" :x2="e.bx" :y2="e.by" stroke="#ffffff" :stroke-width="0.6 * g" />
                </g>
                <g v-else-if="e.kind === 'missile'">
                  <polyline
                    :points="[0.0, 0.25, 0.5, 0.75, 1].map((k) => missilePoint(e, Math.max(0, progress(e) - 0.18 * (1 - k)))).map((pt) => `${pt.x},${pt.y}`).join(' ')"
                    fill="none"
                    stroke="#ffb347"
                    :stroke-width="0.8 * g"
                    stroke-linecap="round"
                    opacity="0.55"
                  />
                  <circle :cx="missilePoint(e, progress(e)).x" :cy="missilePoint(e, progress(e)).y" :r="0.9 * g" fill="#fff1c4" filter="url(#bbGlow)" />
                </g>
                <g v-else-if="e.kind === 'boom'">
                  <circle :cx="e.x" :cy="e.y" :r="(e.big ? 9 : 5) * g * (0.3 + progress(e))" fill="url(#bbBoom)" :opacity="1 - progress(e)" />
                  <circle :cx="e.x" :cy="e.y" :r="(e.big ? 11 : 6) * g * progress(e)" fill="none" stroke="#ffd27a" :stroke-width="0.4 * g" :opacity="1 - progress(e)" />
                </g>
                <circle
                  v-else-if="e.kind === 'shieldhit'"
                  :cx="e.x"
                  :cy="e.y"
                  :r="7.5 * g"
                  fill="rgba(127,231,255,0.12)"
                  stroke="#7fe7ff"
                  :stroke-width="0.6 * g"
                  :opacity="1 - progress(e)"
                />
                <text
                  v-else-if="e.kind === 'text'"
                  :x="e.x"
                  :y="e.y - progress(e) * 8 * g"
                  :opacity="progress(e) < 0.7 ? 1 : (1 - progress(e)) / 0.3"
                  :font-size="(e.tone === 'crit' ? 4.6 : 3.6) * g"
                  class="ftext"
                  :class="e.tone"
                >{{ e.text }}</text>
              </template>
            </template>
          </g>
        </svg>

        <Transition name="duel">
          <BattleDuelScene
            v-if="duel && duelLeft && duelRight"
            ref="duelRef"
            :left="duelLeft"
            :right="duelRight"
            :formation="formation"
            :round="displayRound"
            :speed="speed"
            :skipping="skipping"
            @close="duel = null"
          />
        </Transition>

        <!-- result banner -->
        <div v-if="showResult" class="result" :class="b.status">
          <div class="result-title">{{ statusText(b.status) }}</div>
          <div class="result-sub">
            Você: {{ fmt(sideTotals.player) }} naves restantes · Inimigo: {{ fmt(sideTotals.enemy) }}
          </div>
        </div>
      </div>

      <!-- right column: formations + log -->
      <div class="side-col">
        <div class="duel">
          <div class="duel-head">
            <span>{{ focus ? 'Confronto' : 'Formações' }}</span>
            <span class="muted small">clique numa frota para inspecionar</span>
          </div>
          <div class="duel-body">
            <div v-for="(fl, idx) in [panelLeft, panelRight]" :key="idx" class="formation" :class="fl?.side">
              <template v-if="fl">
                <div class="f-title">
                  <strong>{{ fl.name }}</strong>
                  <span class="attrs" title="Pontaria · Desvio · Crítico · Velocidade">
                    🎯{{ fl.pontaria ?? 0 }} 💨{{ fl.desvio ?? 0 }} ✴{{ fl.critico ?? 0 }} ⚡{{ fl.velocidade ?? 0 }}
                  </span>
                </div>
                <div class="grid" :style="{ gridTemplateColumns: `repeat(${formation.rows}, 1fr)` }">
                  <div v-for="col in formationColumns(fl, idx === 1)" :key="col.row" class="g-col">
                    <div class="g-label">{{ col.label }}</div>
                    <div
                      v-for="cell in col.cells"
                      :key="cell.pos"
                      class="cell"
                      :class="{
                        empty: !cell.stack,
                        dead: cell.stack && cell.stack.quantity_remaining <= 0,
                        firing: focus && cell.stack && focus.firingStackId === cell.stack.id,
                        hit: focus && cell.stack && focus.hitStackIds.includes(cell.stack.id),
                      }"
                      :title="cell.stack ? `${cell.stack.name} — ${CLASS_LABEL[cell.stack.class] || cell.stack.class}, ${weaponOf(cell.stack.weapon_type).label} (alcance ${cell.stack.weapon_range})` : ''"
                    >
                      <template v-if="cell.stack">
                        <svg viewBox="-5 -4 10 8" class="cell-ship" :class="fl.side">
                          <path :d="shipPath(cell.stack.class)" :transform="fl.side === 'enemy' ? 'scale(-1,1)' : ''" />
                        </svg>
                        <div class="cell-info">
                          <div class="cell-name">{{ cell.stack.name }}</div>
                          <div class="cell-qty">
                            {{ fmt(cell.stack.quantity_remaining) }}<span class="muted">/{{ fmt(cell.stack.quantity) }}</span>
                            <span class="wtag" :class="cell.stack.weapon_type || 'none'">{{ weaponOf(cell.stack.weapon_type).label }}</span>
                          </div>
                          <div class="mini-bar"><i class="sh" :style="{ width: pct(cell.stack.shield_remaining, cell.stack.shield_max) + '%' }"></i></div>
                          <div class="mini-bar"><i class="hl" :style="{ width: pct(cell.stack.hull_remaining, cell.stack.hull_max) + '%' }"></i></div>
                        </div>
                      </template>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>

        <div class="log">
          <div v-for="l in log" :key="l.id" class="log-line" :class="[l.kind, l.side]">{{ l.text }}</div>
          <div v-if="!log.length" class="muted">Avance os rounds para ver a batalha acontecer.</div>
        </div>
      </div>
    </div>

  </div>
</template>

<style scoped>
.battle {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}
.muted { color: #7f93b3; }
.small { font-size: 0.72rem; }
.error { color: #ff9090; font-size: 0.85rem; margin: 0; }

/* top bar */
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  padding: 0.5rem 0.8rem;
  border-radius: 10px;
  background: linear-gradient(90deg, rgba(79, 195, 247, 0.12), rgba(16, 24, 42, 0.6) 40%, rgba(16, 24, 42, 0.6) 60%, rgba(255, 107, 107, 0.12));
  border: 1px solid rgba(120, 160, 220, 0.25);
}
.round { display: flex; align-items: baseline; gap: 0.35rem; color: #eaf2ff; }
.round strong { font-size: 1.3rem; }
.round-label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.1em; color: #7f93b3; }
.vs { display: flex; align-items: center; gap: 0.8rem; font-size: 0.85rem; }
.side { display: flex; align-items: center; gap: 0.35rem; }
.side.player { color: #7fd0ff; }
.side.enemy { color: #ff9c8a; }
.side .dot { width: 9px; height: 9px; border-radius: 50%; background: currentColor; box-shadow: 0 0 8px currentColor; }
.vs-x { font-weight: 800; color: #4b5a78; letter-spacing: 0.1em; }
.status {
  font-size: 0.78rem;
  padding: 0.25rem 0.7rem;
  border-radius: 999px;
  border: 1px solid rgba(120, 160, 220, 0.3);
  color: #cfe0ff;
}
.status.won { color: #9df5c0; border-color: #2f7d4e; }
.status.lost, .status.abandoned { color: #ff9090; border-color: #7d2f2f; }

/* layout */
.main {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(320px, 1fr);
  gap: 0.7rem;
  min-height: 0;
}
@media (max-width: 900px) {
  .main { grid-template-columns: 1fr; }
}

/* battlefield */
.field {
  position: relative;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid rgba(120, 160, 220, 0.3);
  background: #060a12;
  aspect-ratio: 1 / 1;
  max-height: 62vh;
  width: 100%;
  justify-self: center;
}
.field-svg { width: 100%; height: 100%; display: block; }
.fleet {
  transition: transform 0.5s cubic-bezier(0.4, 0.1, 0.2, 1);
  cursor: pointer;
}
.fleet-base { fill: rgba(10, 18, 32, 0.85); }
.fleet.player .fleet-ring { fill: none; stroke: #4fc3f7; stroke-width: 0.5; }
.fleet.enemy .fleet-ring { fill: none; stroke: #ff6b6b; stroke-width: 0.5; }
.fleet.active .fleet-ring { stroke-width: 0.9; filter: drop-shadow(0 0 1.5px currentColor); }
.fleet.player .ship { fill: #bfe9ff; stroke: #2a7fd8; stroke-width: 0.35; }
.fleet.enemy .ship { fill: #ffd0c8; stroke: #c0392b; stroke-width: 0.35; }
.fleet.dead { opacity: 0.35; filter: grayscale(1); }
.wreck { stroke: #ff6b6b; stroke-width: 0.8; stroke-linecap: round; }
.fleet-name { font-size: 2.6px; fill: #e6eefc; text-anchor: middle; font-weight: 700; paint-order: stroke; stroke: #060a12; stroke-width: 0.6px; }
.fleet-count { font-size: 2.3px; fill: #cfe0ff; text-anchor: middle; paint-order: stroke; stroke: #060a12; stroke-width: 0.5px; }
.bar-bg { fill: rgba(255, 255, 255, 0.12); }
.bar-shield { fill: #7fe7ff; }
.bar-hull { fill: #5dd68a; }
.ftext {
  text-anchor: middle;
  font-weight: 800;
  paint-order: stroke;
  stroke: #060a12;
  stroke-width: 0.7px;
}
.ftext.hull { fill: #ff7a6a; }
.ftext.shield { fill: #7fe7ff; }
.ftext.miss { fill: #b9c8e6; font-style: italic; }
.ftext.crit { fill: #ffd54a; }
.ftext.kill { fill: #ffb347; }

.duel-enter-active,
.duel-leave-active {
  transition: opacity 0.35s ease, transform 0.35s ease, filter 0.35s ease;
}
.duel-enter-from {
  opacity: 0;
  transform: scale(1.12);
  filter: blur(4px);
}
.duel-leave-to {
  opacity: 0;
  transform: scale(0.94);
}
.btn.ghost.on { border-color: rgba(255, 213, 74, 0.55); color: #ffe39a; }

.result {
  position: absolute;
  z-index: 4;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
  padding: 1rem 2rem;
  border-radius: 14px;
  background: rgba(6, 10, 18, 0.85);
  border: 1px solid rgba(120, 160, 220, 0.4);
  animation: pop 0.4s ease-out;
}
.result.won { border-color: #2f7d4e; box-shadow: 0 0 40px rgba(93, 214, 138, 0.25); }
.result.lost, .result.abandoned { border-color: #7d2f2f; box-shadow: 0 0 40px rgba(255, 107, 107, 0.2); }
.result-title { font-size: 1.8rem; font-weight: 800; color: #eaf2ff; }
.result.won .result-title { color: #9df5c0; }
.result.lost .result-title { color: #ff9090; }
.result-sub { color: #b9c8e6; font-size: 0.85rem; margin-top: 0.3rem; }
@keyframes pop {
  from { transform: translate(-50%, -50%) scale(0.85); opacity: 0; }
  to { transform: translate(-50%, -50%) scale(1); opacity: 1; }
}

/* right column */
.side-col { display: flex; flex-direction: column; gap: 0.6rem; min-height: 0; }
.duel {
  border-radius: 12px;
  border: 1px solid rgba(120, 160, 220, 0.25);
  background: #0a1019;
  padding: 0.55rem;
}
.duel-head { display: flex; justify-content: space-between; align-items: baseline; color: #cfe0ff; font-weight: 700; font-size: 0.85rem; margin-bottom: 0.4rem; }
.duel-body { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
.formation { border-radius: 8px; padding: 0.35rem; background: rgba(255, 255, 255, 0.02); }
.formation.player { box-shadow: inset 0 0 0 1px rgba(79, 195, 247, 0.25); }
.formation.enemy { box-shadow: inset 0 0 0 1px rgba(255, 107, 107, 0.25); }
.f-title { display: flex; flex-direction: column; gap: 0.1rem; font-size: 0.78rem; color: #eaf2ff; margin-bottom: 0.3rem; }
.formation.player .f-title strong { color: #7fd0ff; }
.formation.enemy .f-title strong { color: #ff9c8a; }
.attrs { font-size: 0.66rem; color: #8ea3c4; }
.grid { display: grid; gap: 0.2rem; }
.g-col { display: flex; flex-direction: column; gap: 0.2rem; }
.g-label { font-size: 0.58rem; text-transform: uppercase; letter-spacing: 0.06em; color: #61739a; text-align: center; }
.cell {
  display: flex;
  gap: 0.2rem;
  align-items: center;
  min-height: 34px;
  padding: 0.15rem;
  border-radius: 5px;
  background: rgba(120, 160, 220, 0.07);
  border: 1px solid rgba(120, 160, 220, 0.12);
  transition: box-shadow 0.15s, border-color 0.15s, background 0.15s;
}
.cell.empty { background: rgba(120, 160, 220, 0.025); border-style: dashed; }
.cell.dead { opacity: 0.35; filter: grayscale(1); }
.cell.firing { border-color: #ffd54a; box-shadow: 0 0 8px rgba(255, 213, 74, 0.55); }
.cell.hit { border-color: #ff6b6b; background: rgba(255, 107, 107, 0.16); animation: shake 0.3s; }
@keyframes shake {
  25% { transform: translateX(-2px); }
  75% { transform: translateX(2px); }
}
.cell-ship { width: 18px; height: 14px; flex: none; }
.cell-ship.player path { fill: #bfe9ff; stroke: #2a7fd8; stroke-width: 0.4; }
.cell-ship.enemy path { fill: #ffd0c8; stroke: #c0392b; stroke-width: 0.4; }
.cell-info { min-width: 0; flex: 1; }
.cell-name { font-size: 0.6rem; color: #dfe9ff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cell-qty { font-size: 0.62rem; color: #eaf2ff; font-weight: 700; display: flex; gap: 0.2rem; align-items: center; flex-wrap: wrap; }
.wtag { font-size: 0.5rem; font-weight: 600; padding: 0 0.2rem; border-radius: 3px; background: rgba(255, 255, 255, 0.08); color: #b9c8e6; }
.wtag.machinegun { color: #ffd27a; }
.wtag.laser { color: #7fe7ff; }
.wtag.missile { color: #ffb347; }
.mini-bar { height: 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.1); margin-top: 1px; overflow: hidden; }
.mini-bar i { display: block; height: 100%; transition: width 0.3s; }
.mini-bar .sh { background: #7fe7ff; }
.mini-bar .hl { background: #5dd68a; }

.log {
  flex: 1;
  min-height: 140px;
  max-height: 30vh;
  overflow-y: auto;
  background: #0a1019;
  border: 1px solid rgba(120, 160, 220, 0.18);
  border-radius: 10px;
  padding: 0.45rem 0.6rem;
  font-size: 0.74rem;
  color: #b9c8e6;
}
.log-line { padding: 0.12rem 0; border-bottom: 1px solid rgba(120, 160, 220, 0.05); }
.log-line.round { color: #eaf2ff; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; font-size: 0.68rem; padding-top: 0.35rem; }
.log-line.player.hit, .log-line.player.crit { color: #9fd8ff; }
.log-line.enemy.hit, .log-line.enemy.crit { color: #ffb3a7; }
.log-line.crit { font-weight: 700; }
.log-line.miss { color: #7f93b3; font-style: italic; }
.log-line.dead { color: #ffd27a; font-weight: 700; }
.log-line.warn { color: #ffb347; }
.log-line.end { color: #9df5c0; font-weight: 700; }
.log-line.move { color: #8ea3c4; }

/* controls */
.controls {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  justify-content: center;
  position: sticky;
  top: 0;
  z-index: 5;
  padding: 0.35rem 0;
  background: #0b111c;
}
.btn {
  padding: 0.5rem 1rem;
  border: none;
  border-radius: 8px;
  font-weight: 700;
  cursor: pointer;
  background: linear-gradient(135deg, #4fc3f7, #2a7fd8);
  color: #04101f;
}
.btn:disabled { background: #2a3550; color: #7f93b3; cursor: default; }
.btn.ghost { background: transparent; border: 1px solid rgba(120, 160, 220, 0.3); color: #cfe0ff; }
.btn.ghost:disabled { opacity: 0.45; }
.btn.danger { background: transparent; border: 1px solid rgba(179, 69, 58, 0.5); color: #e0857c; }
.btn.reward { background: linear-gradient(135deg, #f4c542, #d69a2e); color: #1a1204; }
.rewards {
  font-size: 0.82rem;
  color: #e6eefc;
  background: rgba(93, 214, 138, 0.1);
  border: 1px solid rgba(93, 214, 138, 0.3);
  border-radius: 8px;
  padding: 0.5rem 0.7rem;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
</style>
