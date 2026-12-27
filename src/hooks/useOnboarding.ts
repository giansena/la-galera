import { useCallback, useState } from 'react'

/**
 * Clave de persistencia del onboarding.
 *
 * Versionado en releases:
 *  - El sufijo `_v1` es la "versión" del onboarding. Mientras no cambie,
 *    la bienvenida se muestra UNA sola vez por dispositivo/navegador.
 *  - Si en una release futura se quiere volver a mostrar la bienvenida a todos
 *    los usuarios (p. ej. cambios de marca o un nuevo flujo inicial), basta con
 *    incrementar el sufijo: `la_galera_onboarded_v1` -> `la_galera_onboarded_v2`.
 *    Las claves anteriores quedan ignoradas y la app vuelve a arrancar en bienvenida.
 *  - Fuera de ese caso, solo se vuelve a mostrar si el usuario limpia el
 *    almacenamiento del sitio o reinstala la PWA.
 */
export const ONBOARDING_KEY = 'la_galera_onboarded_v1'

function readOnboarded(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_KEY) === 'true'
  } catch {
    // Modo privado restringido o storage deshabilitado: tratamos como no ingresado.
    return false
  }
}

export function useOnboarding() {
  const [onboarded, setOnboarded] = useState<boolean>(readOnboarded)

  const completeOnboarding = useCallback(() => {
    try {
      window.localStorage.setItem(ONBOARDING_KEY, 'true')
    } catch {
      // Si no se puede persistir, igual avanzamos en la sesión actual.
    }
    setOnboarded(true)
  }, [])

  return { onboarded, completeOnboarding }
}
