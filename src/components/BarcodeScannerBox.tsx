import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Lector de códigos de barras que usa la cámara del celular o tablet.
 *
 * Flujo de permiso:
 *  - `checking`   consulta la Permissions API (si existe).
 *  - `prompt`     el permiso no fue otorgado aún: se muestra una tarjeta con
 *                 el aviso y un botón "Activar cámara" (gesto de usuario).
 *  - `starting`   se pidió `getUserMedia` y se está abriendo el stream.
 *  - `scanning`   cámara activa y decodificando.
 *  - `paused`     la pestaña quedó oculta; se reanuda al volver.
 *  - `denied`     permiso rechazado: instrucciones para habilitarlo.
 *  - `unavailable` sin cámara o `getUserMedia` no soportado.
 *  - `error`      fallo genérico al iniciar.
 */
export type ScannerStatus =
  | 'checking'
  | 'prompt'
  | 'starting'
  | 'scanning'
  | 'paused'
  | 'denied'
  | 'unavailable'
  | 'error'

type BarcodeScannerBoxProps = {
  onDetected: (code: string) => void
  /** Si es `true`, el escáner sigue mostrando la cámara pero ignora lecturas. */
  paused?: boolean
  /** Ventana en ms durante la cual se ignora el mismo código repetido. */
  cooldownMs?: number
}

type StopFn = () => void

const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] as const

/** Recuerda, durante la sesión, que el usuario ya activó la cámara en este dispositivo. */
const CAMERA_SESSION_KEY = 'la_galera_camera_granted'

async function queryCameraPermission(): Promise<PermissionStatus | null> {
  try {
    if (!navigator.permissions?.query) return null
    return await navigator.permissions.query({ name: 'camera' as PermissionName })
  } catch {
    return null
  }
}

function rememberGranted(granted: boolean) {
  try {
    if (granted) window.sessionStorage.setItem(CAMERA_SESSION_KEY, '1')
    else window.sessionStorage.removeItem(CAMERA_SESSION_KEY)
  } catch {
    // sessionStorage no disponible: ignoramos.
  }
}

function wasGrantedThisSession(): boolean {
  try {
    return window.sessionStorage.getItem(CAMERA_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

const INDICATOR: Record<ScannerStatus, { label: string; tone: 'ok' | 'pending' | 'off' }> = {
  checking: { label: 'Permiso pendiente', tone: 'pending' },
  prompt: { label: 'Permiso pendiente', tone: 'pending' },
  starting: { label: 'Iniciando cámara', tone: 'pending' },
  scanning: { label: 'Cámara activa', tone: 'ok' },
  paused: { label: 'Cámara en pausa', tone: 'pending' },
  denied: { label: 'Sin acceso', tone: 'off' },
  unavailable: { label: 'Sin acceso', tone: 'off' },
  error: { label: 'Sin acceso', tone: 'off' },
}

export function BarcodeScannerBox({ onDetected, paused = false, cooldownMs = 1200 }: BarcodeScannerBoxProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const stopRef = useRef<StopFn | null>(null)
  const generationRef = useRef(0)
  const lastReadRef = useRef<{ code: string; at: number } | null>(null)
  const pausedRef = useRef(paused)
  const onDetectedRef = useRef(onDetected)
  const statusRef = useRef<ScannerStatus>('checking')
  const [status, setStatusState] = useState<ScannerStatus>('checking')
  const [engine, setEngine] = useState<'native' | 'zxing' | null>(null)
  const [flash, setFlash] = useState(false)

  pausedRef.current = paused
  onDetectedRef.current = onDetected

  const setStatus = useCallback((next: ScannerStatus) => {
    statusRef.current = next
    setStatusState(next)
  }, [])

  const handleRead = useCallback(
    (code: string) => {
      if (pausedRef.current) return
      const now = Date.now()
      const last = lastReadRef.current
      if (last && last.code === code && now - last.at < cooldownMs) return
      lastReadRef.current = { code, at: now }
      setFlash(true)
      window.setTimeout(() => setFlash(false), 220)
      onDetectedRef.current(code)
    },
    [cooldownMs],
  )

  const stop = useCallback(() => {
    generationRef.current++
    stopRef.current?.()
    stopRef.current = null
  }, [])

  const start = useCallback(async () => {
    const video = videoRef.current
    if (!video) return
    stopRef.current?.()
    stopRef.current = null
    const generation = ++generationRef.current
    const isStale = () => generation !== generationRef.current

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unavailable')
      return
    }

    setStatus('starting')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
    } catch (err) {
      if (isStale()) return
      const name = (err as DOMException)?.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        rememberGranted(false)
        setStatus('denied')
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setStatus('unavailable')
      } else {
        setStatus('error')
      }
      return
    }

    if (isStale()) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }

    rememberGranted(true)
    video.srcObject = stream
    try {
      await video.play()
    } catch {
      // Autoplay bloqueado: el usuario puede reintentar con el botón.
    }

    const stopStream = () => {
      stream.getTracks().forEach((t) => t.stop())
      if (video.srcObject === stream) video.srcObject = null
    }

    if (typeof window.BarcodeDetector === 'function') {
      const detector = new window.BarcodeDetector({ formats: [...BARCODE_FORMATS] })
      let cancelled = false
      let rafId = 0
      let lastTick = 0

      const tick = async (ts: number) => {
        if (cancelled) return
        // ~12 fps de análisis es suficiente y ahorra batería en móviles.
        if (ts - lastTick >= 80 && video.readyState >= 2 && !pausedRef.current) {
          lastTick = ts
          try {
            const codes = await detector.detect(video)
            if (!cancelled && codes.length > 0 && codes[0].rawValue) handleRead(codes[0].rawValue)
          } catch {
            // Frame no decodificable; seguimos.
          }
        }
        if (!cancelled) rafId = requestAnimationFrame(tick)
      }

      rafId = requestAnimationFrame(tick)
      stopRef.current = () => {
        cancelled = true
        cancelAnimationFrame(rafId)
        stopStream()
      }
      setEngine('native')
      setStatus('scanning')
      return
    }

    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser')
      if (isStale()) {
        stopStream()
        return
      }
      const reader = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 120 })
      const controls = await reader.decodeFromStream(stream, video, (result) => {
        if (result) handleRead(result.getText())
      })
      if (isStale()) {
        controls.stop()
        stopStream()
        return
      }
      stopRef.current = () => {
        controls.stop()
        stopStream()
      }
      setEngine('zxing')
      setStatus('scanning')
    } catch {
      stopStream()
      setStatus('error')
    }
  }, [handleRead, setStatus])

  // Arranque: solo abrimos la cámara automáticamente si el permiso ya está otorgado.
  useEffect(() => {
    let cancelled = false
    let permission: PermissionStatus | null = null

    const onPermissionChange = () => {
      if (!permission) return
      if (permission.state === 'granted' && statusRef.current === 'prompt') void start()
      if (permission.state === 'denied') {
        stop()
        setStatus('denied')
      }
    }

    const init = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unavailable')
        return
      }
      permission = await queryCameraPermission()
      if (cancelled) return
      permission?.addEventListener('change', onPermissionChange)

      const state = permission?.state
      if (state === 'granted' || (state !== 'denied' && wasGrantedThisSession())) void start()
      else if (state === 'denied') setStatus('denied')
      else setStatus('prompt')
    }

    void init()
    return () => {
      cancelled = true
      permission?.removeEventListener('change', onPermissionChange)
      stop()
    }
  }, [start, stop, setStatus])

  // Pausa al ocultar la pestaña y reanuda al volver. Al abandonar la página (gesto "Atrás"
  // fuera de la PWA, cierre) se libera la cámara de inmediato.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        if (statusRef.current === 'scanning' || statusRef.current === 'starting') {
          stop()
          setStatus('paused')
        }
      } else if (statusRef.current === 'paused') {
        void start()
      }
    }
    const onPageHide = () => stop()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [start, stop, setStatus])

  const showVideo = status === 'scanning' || status === 'starting'
  const showCard = !showVideo && status !== 'checking'
  const indicator = INDICATOR[status]

  return (
    <div
      className={`scanner${flash ? ' scanner--flash' : ''}${paused ? ' scanner--paused' : ''}${showCard ? ' scanner--card' : ''}`}
    >
      <video
        ref={videoRef}
        className="scanner__video"
        playsInline
        muted
        autoPlay
        aria-label="Visor de la cámara del dispositivo para códigos de barras"
        hidden={!showVideo}
      />

      <span className={`scanner__status scanner__status--${indicator.tone}`} role="status">
        <span className="scanner__status-dot" aria-hidden="true" />
        {indicator.label}
      </span>

      {showVideo && (
        <div className="scanner__overlay" aria-hidden="true">
          <div className="scanner__frame">
            <span className="scanner__corner scanner__corner--tl" />
            <span className="scanner__corner scanner__corner--tr" />
            <span className="scanner__corner scanner__corner--bl" />
            <span className="scanner__corner scanner__corner--br" />
            {status === 'scanning' && !paused && <span className="scanner__beam" />}
          </div>
        </div>
      )}

      {status === 'scanning' && engine && (
        <span className="scanner__engine" aria-hidden="true">
          {engine === 'native' ? 'Detector nativo' : 'ZXing'}
        </span>
      )}

      {paused && status === 'scanning' && (
        <p className="scanner__hint scanner__hint--center">Confirmá el ítem para seguir</p>
      )}

      {status === 'checking' && <p className="scanner__hint">Comprobando permiso de cámara</p>}

      {status === 'prompt' && (
        <div className="scanner__card">
          <p className="scanner__card-eyebrow">Cámara del dispositivo</p>
          <h2 className="scanner__card-title">Activar la cámara para escanear</h2>
          <p className="scanner__card-text">
            Se usará la cámara del celular o tablet para leer el código de barras. El navegador te pedirá
            permiso una sola vez.
          </p>
          <button type="button" className="btn btn--primary scanner__card-action" onClick={() => void start()} autoFocus>
            Activar cámara
          </button>
          <p className="scanner__card-note">También podés ingresar el código manualmente.</p>
        </div>
      )}

      {(status === 'denied' || status === 'unavailable' || status === 'error' || status === 'paused') && (
        <div className="scanner__card" role="status">
          <p className="scanner__card-eyebrow">Cámara del dispositivo</p>
          <h2 className="scanner__card-title">
            {status === 'denied' && 'Sin acceso a la cámara'}
            {status === 'unavailable' && 'No se encontró una cámara'}
            {status === 'error' && 'No se pudo iniciar la cámara'}
            {status === 'paused' && 'Cámara en pausa'}
          </h2>
          <p className="scanner__card-text">
            {status === 'denied' &&
              'El permiso fue rechazado. Habilitá la cámara para este sitio desde el ícono de candado o los ajustes del navegador y volvé a intentar.'}
            {status === 'unavailable' &&
              'Este dispositivo no tiene una cámara disponible o está siendo usada por otra aplicación.'}
            {status === 'error' && 'Ocurrió un problema al abrir la cámara. Probá de nuevo en unos segundos.'}
            {status === 'paused' && 'Se detuvo al salir de la pestaña. Reanudala cuando quieras.'}
          </p>
          <button type="button" className="btn btn--ghost scanner__card-action" onClick={() => void start()}>
            {status === 'paused' ? 'Reanudar' : 'Reintentar'}
          </button>
          <p className="scanner__card-note">Mientras tanto, podés ingresar el código manualmente.</p>
        </div>
      )}
    </div>
  )
}
