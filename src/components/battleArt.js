// Shared battle art: ship silhouettes (pointing right, ~±4.6 units) and
// weapon presentation, used by the battlefield map and the duel scene.

export const SHIP_PATHS = {
  fighter: 'M4 0 L-3 -2.6 L-1.6 0 L-3 2.6 Z',
  frigate: 'M3.6 0 L1 -2.4 L-3.4 -2.4 L-2.4 0 L-3.4 2.4 L1 2.4 Z',
  cruiser: 'M4.4 0 L2 -1.6 L-1 -1.6 L-2.2 -3.2 L-3.6 -3.2 L-3 0 L-3.6 3.2 L-2.2 3.2 L-1 1.6 L2 1.6 Z',
  battleship: 'M4.6 -1 L4.6 1 L2.6 2.6 L-3.8 2.6 L-4.4 1.2 L-4.4 -1.2 L-3.8 -2.6 L2.6 -2.6 Z',
}

export function shipPath(cls) {
  return SHIP_PATHS[cls] || SHIP_PATHS.cruiser
}

export const CLASS_LABEL = { fighter: 'Caça', frigate: 'Fragata', cruiser: 'Cruzador', battleship: 'Encouraçado' }

export const WEAPON = {
  machinegun: { label: 'Balística', color: '#ffd27a', dur: 380 },
  laser: { label: 'Laser', color: '#7fe7ff', dur: 320 },
  missile: { label: 'Míssil', color: '#ffb347', dur: 650 },
  none: { label: 'Impacto', color: '#cfe0ff', dur: 300 },
}

export function weaponOf(type) {
  return WEAPON[type] || WEAPON.none
}
