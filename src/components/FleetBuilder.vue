<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useCommanderStore } from '../stores/commanders'
import { useGameStore } from '../stores/game'

/**
 * Fleet builder: name a fleet, assign a commander, and compose it from ship
 * designs (up to 12 slots x 5000 each). Ships come from available inventory
 * (owned minus reserved by other fleets). Shows live aggregated stats after
 * saving (server-computed).
 *
 * Formation: stacks sit on a rows x cols grid (row 0 = front line). Stacks
 * without a chosen cell are auto-placed by role (ballistic front, laser
 * middle, missile back) with the same rule as the backend; moving one stack
 * pins the whole layout so it stays exactly as arranged.
 */
const emit = defineEmits(['close'])

const store = useCommanderStore()
const game = useGameStore()

const name = ref('')
const commanderId = ref(null)
// designId -> quantity
const picked = ref({})
const editingId = ref(null)
// designId -> chosen formation cell (absent = auto-placed)
const positions = ref({})
const selectedStack = ref(null)
const flash = ref(null)

const CLASS_LABELS = { cruiser: 'Cruzador', battleship: 'Encouraçado', frigate: 'Fragata', fighter: 'Caça' }

onMounted(() => {
  store.loadFleets()
  // Ensure the shared energy pool is available for the refuel controls.
  if (!game.base) game.loadBase()
})

const maxSlots = computed(() => store.limits.max_slots)
const maxPerSlot = computed(() => store.limits.max_per_slot)

const usedSlots = computed(() => Object.values(picked.value).filter((q) => q > 0).length)

// Available quantity for a design, adding back what THIS fleet already reserves
// when editing so the player can keep/raise its own allocation.
function availableFor(designId) {
  const ship = store.availableShips.find((s) => s.ship_design_id === designId)
  const base = ship ? ship.available : 0
  if (!editingId.value) return base
  const fleet = store.fleets.find((f) => f.id === editingId.value)
  const own = fleet?.slots.find((s) => s.ship_design_id === designId)?.quantity || 0
  return base + own
}

function qtyFor(id) {
  return picked.value[id] || 0
}

function setQty(designId, value) {
  const max = Math.min(maxPerSlot.value, availableFor(designId))
  let n = parseInt(value, 10) || 0
  n = Math.max(0, Math.min(max, n))
  // Enforce the 12-slot cap: can't add a NEW design beyond the limit.
  if (n > 0 && !(picked.value[designId] > 0) && usedSlots.value >= maxSlots.value) {
    return
  }
  if (n === 0) delete picked.value[designId]
  else picked.value[designId] = n
}

const valid = computed(() => usedSlots.value >= 1 && usedSlots.value <= maxSlots.value && name.value.trim().length > 0)

function startNew() {
  editingId.value = null
  name.value = ''
  commanderId.value = null
  picked.value = {}
  positions.value = {}
  selectedStack.value = null
}

function editFleet(f) {
  editingId.value = f.id
  name.value = f.name
  commanderId.value = f.commander_id
  const p = {}
  const pos = {}
  for (const s of f.slots) {
    p[s.ship_design_id] = s.quantity
    if (!s.position_auto && s.position !== null && s.position !== undefined) pos[s.ship_design_id] = s.position
  }
  picked.value = p
  positions.value = pos
  selectedStack.value = null
}

// --- formation ---
const rows = computed(() => store.limits.formation_rows || 3)
const cols = computed(() => store.limits.formation_cols || 4)
const ROW_LABELS = ['Frente', 'Meio', 'Retaguarda']
function rowLabel(r) {
  if (r === 0) return ROW_LABELS[0]
  if (r === rows.value - 1) return ROW_LABELS[2]
  return ROW_LABELS[1]
}
const WEAPON_LABELS = { machinegun: 'Balística', laser: 'Laser', missile: 'Míssil' }

function shipInfo(designId) {
  return store.availableShips.find((s) => s.ship_design_id === Number(designId)) || {}
}

function preferredRow(weapon) {
  const last = rows.value - 1
  if (weapon === 'missile') return last
  if (weapon === 'laser') return Math.min(1, last)
  return 0
}

/** Mirror of App\Services\Formation::assign (explicit cells, then auto by role). */
const layout = computed(() => {
  const ids = Object.keys(picked.value).filter((id) => picked.value[id] > 0).map(Number)
  const size = rows.value * cols.value
  const taken = new Set()
  const out = {}
  for (const id of ids) {
    const p = positions.value[id]
    if (p !== undefined && p >= 0 && p < size && !taken.has(p)) {
      taken.add(p)
      out[id] = p
    }
  }
  const pending = ids.filter((id) => out[id] === undefined).sort((a, b) => (shipInfo(b).hull || 0) - (shipInfo(a).hull || 0))
  for (const id of pending) {
    const pref = preferredRow(shipInfo(id).weapon_type)
    const order = [pref]
    for (let d = 1; d < rows.value; d++) {
      if (pref - d >= 0) order.push(pref - d)
      if (pref + d < rows.value) order.push(pref + d)
    }
    let pos = 0
    search: for (const r of order) {
      for (let c = 0; c < cols.value; c++) {
        if (!taken.has(r * cols.value + c)) {
          pos = r * cols.value + c
          break search
        }
      }
    }
    taken.add(pos)
    out[id] = pos
  }
  return out
})

const cellOccupant = computed(() => {
  const m = {}
  for (const [id, pos] of Object.entries(layout.value)) m[pos] = Number(id)
  return m
})

/** Columns for display: back on the left, front on the right (facing the enemy). */
const formationColumns = computed(() =>
  [...Array(rows.value).keys()].reverse().map((r) => ({
    row: r,
    cells: [...Array(cols.value).keys()].map((c) => r * cols.value + c),
  })),
)

function moveStack(designId, cell) {
  // Pin the current layout, then move (swapping with whoever is there).
  const pinned = { ...layout.value }
  const from = pinned[designId]
  const other = cellOccupant.value[cell]
  pinned[designId] = cell
  if (other !== undefined && other !== designId) pinned[other] = from
  positions.value = pinned
  selectedStack.value = null
}

function onCellClick(cell) {
  const occupant = cellOccupant.value[cell]
  if (selectedStack.value !== null) {
    if (occupant === selectedStack.value) selectedStack.value = null
    else moveStack(selectedStack.value, cell)
  } else if (occupant !== undefined) {
    selectedStack.value = occupant
  }
}

function onDragStart(designId, e) {
  e.dataTransfer.setData('text/plain', String(designId))
  e.dataTransfer.effectAllowed = 'move'
}
function onDrop(cell, e) {
  const id = Number(e.dataTransfer.getData('text/plain'))
  if (id) moveStack(id, cell)
}

function autoArrange() {
  positions.value = {}
  selectedStack.value = null
}

async function save() {
  if (!valid.value) return
  const slots = Object.entries(picked.value)
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({
      ship_design_id: Number(id),
      quantity: q,
      // Only pinned cells are sent; the rest stay auto-placed by the server.
      position: positions.value[id] !== undefined ? layout.value[id] : null,
    }))

  const payload = { name: name.value.trim(), commander_id: commanderId.value, slots }
  const ok = await store.saveFleet(payload, editingId.value)
  if (ok) {
    flash.value = 'Frota salva!'
    startNew()
    setTimeout(() => (flash.value = null), 2000)
  } else {
    flash.value = store.error
    setTimeout(() => (flash.value = null), 3000)
  }
}

async function remove(f) {
  if (!confirm(`Desfazer a frota "${f.name}"? As naves e a energia voltam ao estoque.`)) return
  const ok = await store.deleteFleet(f.id)
  if (ok) {
    // Refunded energy changes the pool shown in the resource bar.
    await game.refreshBase?.()
  }
  if (editingId.value === f.id) startNew()
}

// --- energy / refuel ---

// The player's shared energy pool (from the base resources snapshot).
const energyPool = computed(() => game.base?.resources?.energy ?? 0)

// Slider position per fleet id. Initialized lazily to the fleet's current
// energy the first time we render its control.
const refuelDraft = reactive({})

function draftFor(f) {
  if (refuelDraft[f.id] === undefined) refuelDraft[f.id] = f.energy
  return refuelDraft[f.id]
}

// Max the slider can reach for a fleet: its tank capacity, but never asking
// for more energy than the pool can currently supply on top of what it holds.
function refuelMax(f) {
  const capacity = f.energy_capacity || 0
  return Math.min(capacity, f.energy + energyPool.value)
}

function onDraftInput(f, value) {
  const n = Math.max(0, Math.min(refuelMax(f), parseInt(value, 10) || 0))
  refuelDraft[f.id] = n
}

const refuelingId = ref(null)

async function applyRefuel(f) {
  const target = refuelDraft[f.id]
  if (target === undefined || target === f.energy) return
  refuelingId.value = f.id
  const ok = await store.refuelFleet(f.id, target)
  if (ok) {
    // Pool changed: refresh the base snapshot so the resource bar is accurate.
    await game.refreshBase?.()
    delete refuelDraft[f.id]
    flash.value = 'Frota reabastecida!'
    setTimeout(() => (flash.value = null), 2000)
  } else {
    flash.value = store.error
    setTimeout(() => (flash.value = null), 3000)
  }
  refuelingId.value = null
}

function close() {
  emit('close')
}
</script>

<template>
  <div class="modal-backdrop" @click.self="close">
    <div class="modal">
      <header class="modal-head">
        <h2>{{ editingId ? 'Editar frota' : 'Montar frota' }}</h2>
        <button class="x" title="Fechar" @click="close">✕</button>
      </header>

      <div class="builder">
        <!-- Composition -->
        <div class="col">
          <label>Nome da frota</label>
          <input v-model="name" maxlength="60" placeholder="Ex.: 1ª Esquadra" />

          <label style="margin-top:.6rem;">Comandante</label>
          <select v-model="commanderId">
            <option :value="null">— sem comandante —</option>
            <option v-for="c in store.fleetCommanders" :key="c.id" :value="c.id">
              {{ c.name }} (Ranking {{ c.rank_label }})
            </option>
          </select>

          <h3>Naves disponíveis <small class="muted">({{ usedSlots }}/{{ maxSlots }} slots)</small></h3>
          <p v-if="store.availableShips.length === 0" class="muted">Nenhuma nave construída. Produza naves no hangar.</p>
          <div v-else class="ship-list">
            <div v-for="s in store.availableShips" :key="s.ship_design_id" class="ship">
              <span class="ship-info">
                <strong>{{ s.name }}</strong>
                <small>{{ CLASS_LABELS[s.class] || s.class }} · disp. {{ availableFor(s.ship_design_id) }}</small>
              </span>
              <input
                type="number" min="0" :max="Math.min(maxPerSlot, availableFor(s.ship_design_id))"
                :value="qtyFor(s.ship_design_id)"
                @input="setQty(s.ship_design_id, $event.target.value)"
              />
            </div>
          </div>

          <template v-if="usedSlots > 0">
            <h3 class="formation-head">
              Formação
              <small class="muted">arraste, ou clique numa pilha e depois na célula de destino</small>
            </h3>
            <div class="formation" :style="{ gridTemplateColumns: `repeat(${rows}, 1fr) auto` }">
              <div v-for="col in formationColumns" :key="col.row" class="f-col">
                <div class="f-label">{{ rowLabel(col.row) }}</div>
                <div
                  v-for="cell in col.cells"
                  :key="cell"
                  class="f-cell"
                  :class="{ filled: cellOccupant[cell] !== undefined, selected: selectedStack !== null && cellOccupant[cell] === selectedStack, target: selectedStack !== null && cellOccupant[cell] !== selectedStack }"
                  @click="onCellClick(cell)"
                  @dragover.prevent
                  @drop.prevent="onDrop(cell, $event)"
                >
                  <div
                    v-if="cellOccupant[cell] !== undefined"
                    class="f-stack"
                    draggable="true"
                    @dragstart="onDragStart(cellOccupant[cell], $event)"
                  >
                    <strong>{{ shipInfo(cellOccupant[cell]).name }}</strong>
                    <small>
                      {{ qtyFor(cellOccupant[cell]) }}× ·
                      {{ WEAPON_LABELS[shipInfo(cellOccupant[cell]).weapon_type] || 'Sem arma' }}
                    </small>
                  </div>
                </div>
              </div>
              <div class="f-enemy">➜ inimigo</div>
            </div>
            <p class="muted f-hint">
              A frente recebe os tiros primeiro; mísseis inimigos miram a retaguarda.
              <button class="link" type="button" @click="autoArrange">Auto-organizar</button>
            </p>
          </template>

          <button class="save" :disabled="!valid" @click="save">
            {{ editingId ? 'Salvar alterações' : 'Criar frota' }}
          </button>
          <button v-if="editingId" class="cancel" @click="startNew">Cancelar edição</button>
          <transition name="fade"><p v-if="flash" class="flash">{{ flash }}</p></transition>
        </div>

        <!-- Existing fleets -->
        <div class="col fleets">
          <h3>Minhas frotas</h3>
          <p v-if="store.fleets.length === 0" class="muted">Nenhuma frota ainda.</p>
          <div v-for="f in store.fleets" :key="f.id" class="fleet" :class="{ active: f.id === editingId }">
            <div class="fleet-head">
              <strong>{{ f.name }}</strong>
              <span class="fleet-actions">
                <button class="mini" @click="editFleet(f)">Editar</button>
                <button class="mini danger" @click="remove(f)">✕</button>
              </span>
            </div>
            <p class="fleet-meta">
              Comandante: {{ f.commander_name || '—' }} · {{ f.summary.ships }} naves
            </p>
            <p class="fleet-stats">
              ⚔ {{ f.summary.attack }} · 🛡 {{ f.summary.shield }} · 🧱 {{ f.summary.hull }} · 🚀 {{ f.summary.movement }}
            </p>

            <!-- Energy tank + refuel slider -->
            <div class="energy">
              <div class="energy-head">
                <span :class="{ stranded: f.energy <= 0 }">
                  ⚡ {{ f.energy }} / {{ f.energy_capacity }}
                  <template v-if="f.energy_capacity > 0">
                    ({{ Math.round((f.energy / f.energy_capacity) * 100) }}%)
                  </template>
                </span>
                <small v-if="f.energy <= 0 && f.energy_capacity > 0" class="stranded">
                  Sem energia — não pode se mover
                </small>
              </div>

              <template v-if="f.in_battle">
                <p class="muted">Frota em investigação — não pode ser reabastecida.</p>
              </template>
              <template v-else-if="f.energy_capacity <= 0">
                <p class="muted">Este modelo não possui capacidade de energia configurada.</p>
              </template>
              <template v-else>
                <input
                  class="slider"
                  type="range"
                  min="0"
                  :max="f.energy_capacity"
                  :value="draftFor(f)"
                  @input="onDraftInput(f, $event.target.value)"
                />
                <div class="energy-row">
                  <small class="muted">
                    Alvo: {{ draftFor(f) }} ⚡
                    <template v-if="draftFor(f) > f.energy">
                      · custo {{ draftFor(f) - f.energy }} do estoque
                    </template>
                    <template v-else-if="draftFor(f) < f.energy">
                      · devolve {{ f.energy - draftFor(f) }} ao estoque
                    </template>
                    · estoque {{ energyPool }} ⚡
                  </small>
                  <button
                    class="mini"
                    :disabled="draftFor(f) === f.energy || refuelingId === f.id"
                    @click="applyRefuel(f)"
                  >
                    {{ refuelingId === f.id ? '...' : 'Aplicar' }}
                  </button>
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-backdrop { position: fixed; inset: 0; background: rgba(4,8,16,.66); display: grid; place-items: center; z-index: 65; }
.modal { width: min(880px, 95vw); max-height: 90vh; overflow-y: auto; background: #0e1524; border: 1px solid rgba(120,160,220,.25); border-radius: 14px; padding: 1.2rem 1.3rem; box-shadow: 0 20px 60px rgba(0,0,0,.55); }
.modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem; }
.modal-head h2 { margin: 0; font-size: 1.15rem; color: #eaf2ff; }
.x { background: transparent; border: 1px solid rgba(120,160,220,.3); color: #cfe0ff; border-radius: 7px; width: 30px; height: 30px; cursor: pointer; }
.x:hover { border-color: #ff8080; color: #ff8080; }
.builder { display: grid; grid-template-columns: 1.3fr 1fr; gap: 1.2rem; }
@media (max-width: 680px) { .builder { grid-template-columns: 1fr; } }
.col label { display: block; font-size: .78rem; color: #9fb2cf; margin-bottom: .25rem; }
.col input, .col select { width: 100%; padding: .5rem .6rem; border-radius: 8px; border: 1px solid rgba(120,160,220,.25); background: #0e1420; color: #eaf2ff; }
.col h3 { margin: 1rem 0 .5rem; font-size: .95rem; }
.muted { color: #7f93b3; font-size: .82rem; }
.ship-list { display: flex; flex-direction: column; gap: .4rem; }
.ship { display: flex; align-items: center; justify-content: space-between; gap: .6rem; padding: .5rem .6rem; border-radius: 9px; border: 1px solid rgba(120,160,220,.2); background: #131c30; }
.ship-info { display: flex; flex-direction: column; }
.ship-info small { color: #8496b5; }
.ship input { width: 84px; }
.save { width: 100%; margin-top: .8rem; padding: .6rem; border: none; border-radius: 8px; background: linear-gradient(135deg,#4fc3f7,#2a7fd8); color: #04101f; font-weight: 700; cursor: pointer; }
.save:disabled { opacity: .4; cursor: not-allowed; }
.cancel { width: 100%; margin-top: .4rem; padding: .45rem; border: 1px solid rgba(120,160,220,.3); border-radius: 8px; background: transparent; color: #cfe0ff; cursor: pointer; }
.flash { font-size: .82rem; color: #8fd39a; margin: .6rem 0 0; text-align: center; }
.fleets .fleet { border: 1px solid rgba(120,160,220,.2); border-radius: 10px; padding: .7rem; background: #131c30; margin-bottom: .6rem; }
.fleets .fleet.active { border-color: #4fc3f7; }
.fleet-head { display: flex; align-items: center; justify-content: space-between; }
.fleet-actions { display: flex; gap: .3rem; }
.mini { padding: .25rem .5rem; border-radius: 6px; border: 1px solid rgba(120,160,220,.3); background: #0e1420; color: #cfe0ff; cursor: pointer; font-size: .75rem; }
.mini.danger { border-color: rgba(179,69,58,.5); color: #e08a80; }
.fleet-meta { margin: .4rem 0 .2rem; font-size: .8rem; color: #9fb2cf; }
.fleet-stats { margin: 0 0 .5rem; font-size: .82rem; color: #cfe0ff; }
.energy { border-top: 1px solid rgba(120,160,220,.15); padding-top: .5rem; }
.energy-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; font-size: .82rem; color: #ffd479; }
.energy-head .stranded { color: #e08a80; }
.slider { width: 100%; margin: .45rem 0 .2rem; accent-color: #ffd479; }
.energy-row { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.formation-head { display: flex; flex-direction: column; gap: .15rem; }
.formation-head small { font-weight: 400; }
.formation { display: grid; grid-template-columns: repeat(3, 1fr) auto; gap: .35rem; align-items: stretch; }
.f-col { display: flex; flex-direction: column; gap: .3rem; }
.f-label { font-size: .65rem; text-transform: uppercase; letter-spacing: .06em; color: #7f93b3; text-align: center; }
.f-cell { min-height: 44px; border-radius: 8px; border: 1px dashed rgba(120,160,220,.25); background: rgba(120,160,220,.04); cursor: pointer; display: flex; transition: border-color .15s, background .15s; }
.f-cell.filled { border-style: solid; background: #131c30; }
.f-cell.target:hover { border-color: #4fc3f7; background: rgba(79,195,247,.1); }
.f-cell.selected { border-color: #ffd479; box-shadow: 0 0 8px rgba(255,212,121,.4); }
.f-stack { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: .25rem .4rem; min-width: 0; cursor: grab; }
.f-stack strong { font-size: .72rem; color: #eaf2ff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.f-stack small { font-size: .64rem; color: #8496b5; }
.f-enemy { writing-mode: vertical-rl; font-size: .65rem; color: #e08a80; text-align: center; align-self: center; letter-spacing: .1em; }
.f-hint { margin: .4rem 0 0; }
.link { background: none; border: none; color: #4fc3f7; cursor: pointer; padding: 0; font-size: .8rem; text-decoration: underline; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
