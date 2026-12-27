import { useEffect, useRef, useState } from 'react'

/**
 * Navegación con el botón/gesto "Atrás" del dispositivo.
 *
 * La PWA no usa rutas: cada pantalla con botón "Volver" registra su acción con
 * `useBackHandler(enabled, handler)`. El hook mantiene una pila de handlers y
 * sincroniza `history` para que haya exactamente una entrada por nivel:
 *
 *   [centinela] [menú · depth 0] [nivel 1] [nivel 2] ...
 *
 * - "Atrás" del dispositivo → `popstate` → se ejecuta el handler del tope
 *   (equivale a tocar "Volver"). La pila se achica y el historial queda alineado.
 * - "Volver" de la app → la pila se achica → `history.go(-n)` deja el historial alineado.
 * - Si la pila crece (se abre una pantalla) se hace `pushState` por cada nivel nuevo.
 *
 * Centinela: en el menú principal, un "Atrás" cae sobre la entrada centinela y
 * muestra un aviso discreto durante `EXIT_WINDOW_MS`. Un segundo "Atrás" en esa
 * ventana sale de la PWA; si no, se vuelve a empujar la entrada del menú.
 *
 * La sincronización es convergente: ante cualquier desalineación (reload en
 * profundidad, botón "Adelante", handler que no navega porque está guardando),
 * `sync()` vuelve a alinear historial y pila.
 */

type NavState = { lg: 1; depth: number; sentinel?: boolean }

type Entry = { ref: { current: () => void } }

const EXIT_WINDOW_MS = 2200
/** Margen para que React confirme el cambio de estado disparado por un handler. */
const POST_HANDLER_SYNC_MS = 160

const stack: Entry[] = []
let syncScheduled = false
let traversing = false
let exitHintActive = false
let exitHintTimer = 0
let hintListener: ((active: boolean) => void) | null = null

function readState(raw: unknown = window.history.state): NavState | null {
  if (raw && typeof raw === 'object' && (raw as NavState).lg === 1 && typeof (raw as NavState).depth === 'number') {
    return raw as NavState
  }
  return null
}

function push(depth: number, sentinel = false) {
  const state: NavState = sentinel ? { lg: 1, depth, sentinel: true } : { lg: 1, depth }
  window.history.pushState(state, '', window.location.href)
}

function setExitHint(active: boolean) {
  exitHintActive = active
  hintListener?.(active)
}

function cancelExitHint() {
  if (exitHintTimer) {
    window.clearTimeout(exitHintTimer)
    exitHintTimer = 0
  }
  if (exitHintActive) setExitHint(false)
}

function showExitHint() {
  cancelExitHint()
  setExitHint(true)
  exitHintTimer = window.setTimeout(() => {
    exitHintTimer = 0
    setExitHint(false)
    sync()
  }, EXIT_WINDOW_MS)
}

function sync() {
  if (typeof window === 'undefined' || traversing) return
  let state = readState()
  const depth = stack.length

  if (!state) {
    // Primera carga (o estado ajeno): la entrada actual pasa a ser el centinela.
    window.history.replaceState({ lg: 1, depth: 0, sentinel: true } satisfies NavState, '', window.location.href)
    state = { lg: 1, depth: 0, sentinel: true }
  }

  if (state.sentinel) {
    if (exitHintActive && depth === 0) return
    cancelExitHint()
    push(0)
    state = { lg: 1, depth: 0 }
  }

  if (depth > state.depth) {
    for (let level = state.depth + 1; level <= depth; level++) push(level)
  } else if (depth < state.depth) {
    traversing = true
    window.history.go(depth - state.depth)
  }
}

function scheduleSync() {
  if (syncScheduled) return
  syncScheduled = true
  queueMicrotask(() => {
    syncScheduled = false
    sync()
  })
}

function onPopState(event: PopStateEvent) {
  if (traversing) {
    // Aterrizó un history.go() propio; re-sincronizamos por si la pila cambió mientras tanto.
    traversing = false
    scheduleSync()
    return
  }

  const state = readState(event.state)
  const depth = stack.length
  if (!state) {
    scheduleSync()
    return
  }

  if (state.depth < depth) {
    // "Atrás" del dispositivo: ejecutar los handlers del tope, uno por nivel retrocedido.
    const steps = depth - state.depth
    for (let i = 0; i < steps; i++) stack[depth - 1 - i]?.ref.current()
    window.setTimeout(sync, POST_HANDLER_SYNC_MS)
    return
  }

  if (state.depth > depth) {
    // "Adelante" del navegador: no hay pantalla que restaurar; volvemos al nivel actual.
    traversing = true
    window.history.go(depth - state.depth)
    return
  }

  if (state.sentinel && depth === 0) {
    showExitHint()
    return
  }

  scheduleSync()
}

/**
 * Registra la acción de "Volver" de la pantalla actual mientras `enabled` sea `true`.
 * El handler más reciente es el que responde al botón "Atrás" del dispositivo.
 * Si la pantalla no puede retroceder (p. ej. está guardando), pasá un handler vacío.
 */
export function useBackHandler(enabled: boolean, handler: () => void): void {
  const ref = useRef(handler)
  ref.current = handler

  useEffect(() => {
    if (!enabled) return
    const entry: Entry = { ref }
    stack.push(entry)
    scheduleSync()
    return () => {
      const index = stack.indexOf(entry)
      if (index >= 0) stack.splice(index, 1)
      scheduleSync()
    }
  }, [enabled])
}

/**
 * Instalar una sola vez en la raíz de la app. Devuelve `exitHint` para mostrar el
 * aviso "Tocá Atrás de nuevo para salir" cuando el usuario retrocede desde el menú.
 */
export function useHistoryNavigation(): { exitHint: boolean } {
  const [exitHint, setHint] = useState(false)

  useEffect(() => {
    hintListener = setHint
    window.addEventListener('popstate', onPopState)
    sync()
    return () => {
      window.removeEventListener('popstate', onPopState)
      hintListener = null
      cancelExitHint()
    }
  }, [])

  return { exitHint }
}
