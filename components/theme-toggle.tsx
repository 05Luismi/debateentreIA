"use client"

import * as React from "react"
import { useTheme } from "next-themes"

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  // El tema real solo se conoce en el navegador: en el servidor se pinta vacío
  // para evitar un desajuste de hidratación.
  const mounted = React.useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  )

  const isDark = mounted && resolvedTheme === "dark"
  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      title="Cambiar tema (tecla D)"
      aria-label={isDark ? "Cambiar a tema claro" : "Cambiar a tema oscuro"}
      className="grid size-10 shrink-0 place-items-center rounded-full bg-neu text-lg shadow-neu-sm transition-shadow active:shadow-neu-inset"
    >
      {mounted ? (isDark ? "☀" : "☾") : ""}
    </button>
  )
}

const noopSubscribe = () => () => {}
