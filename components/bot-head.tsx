"use client"

/**
 * Cabeza pequeña de cada personaje (para las personalidades y el chat).
 *
 * Capucha o casco dibujados en SVG con los mismos colores que el personaje 3D
 * y, como visor, un BoopFace original de verdad (cabeza negra y ojos de luz).
 * Si se le pasa `expresion`, la reproduce al aparecer: en el chat, la cabeza
 * de quien habla pone la misma cara que su avatar en el escenario.
 */
import * as React from "react"
import type { BoopFace } from "boopface"

import { BASE_EYES } from "@/components/head-parts"
import { boopAction, type Expression } from "@/lib/expressions"
import type { Provider } from "@/lib/profiles"
import { cn } from "@/lib/utils"

type Look = {
  hood: string
  hoodDark: string
  ear: string
  earInner: string
  earTip: string
  rim: string
}

const LOOK: Record<Provider, Look> = {
  ollama: {
    hood: "#f3f5fb",
    hoodDark: "#c9d2e6",
    ear: "#5a8cf0",
    earInner: "#b3a6f5",
    earTip: "#5a8cf0",
    rim: "#5a8cf0",
  },
  mistral: {
    hood: "#ff7a24",
    hoodDark: "#d9530a",
    ear: "#ff6b12",
    earInner: "#c94e0a",
    earTip: "#2b2527",
    rim: "#e85a08",
  },
  openai: {
    hood: "#4a5878",
    hoodDark: "#161c2a",
    ear: "#121823",
    earInner: "#121823",
    earTip: "#121823",
    rim: "#0b0f17",
  },
}

const NAME: Record<Provider, string> = {
  openai: "OpenAI",
  mistral: "Mistral",
  ollama: "Iris (DeepSeek)",
}

export function BotHead({
  provider,
  size = 44,
  expresion,
  className,
}: {
  provider: Provider
  /** Ancho en px. */
  size?: number
  /** Expresión que reproduce al aparecer (opcional). */
  expresion?: Expression
  className?: string
}) {
  const look = LOOK[provider]
  const id = React.useId().replace(/:/g, "")
  const face = React.useRef<BoopFace>(null)
  const visor = Math.round(size * 0.62)

  React.useEffect(() => {
    let cancelled = false
    import("boopface")
      .then(() => customElements.whenDefined("boop-face"))
      .then(() => {
        if (!cancelled && expresion && expresion !== "idle")
          face.current?.play(boopAction(expresion))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [expresion])

  const fox = provider !== "openai"
  return (
    <span
      role="img"
      aria-label={`Cabeza de ${NAME[provider]}`}
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 100 100"
        className="absolute inset-0 size-full overflow-visible"
        aria-hidden
      >
        <defs>
          <radialGradient id={`${id}-hood`} cx="0.38" cy="0.3" r="0.8">
            <stop offset="0" stopColor={look.hood} />
            <stop offset="1" stopColor={look.hoodDark} />
          </radialGradient>
        </defs>
        {fox ? (
          <>
            {/* Orejas de zorro con punta e interior */}
            {[-1, 1].map((s) => (
              <g
                key={s}
                transform={`translate(${50 + s * 24} 30) rotate(${s * 22})`}
              >
                <path d="M-14 8 L0 -26 L14 8 Z" fill={look.ear} />
                <path d="M-7 -9 L0 -26 L7 -9 Z" fill={look.earTip} />
                <path
                  d="M-7 6 L0 -14 L7 6 Z"
                  fill={look.earInner}
                  opacity="0.9"
                />
              </g>
            ))}
          </>
        ) : (
          <>
            {/* Auriculares del casco con anillo de luz */}
            {[-1, 1].map((s) => (
              <g key={s}>
                <ellipse
                  cx={50 + s * 40}
                  cy="56"
                  rx="9"
                  ry="14"
                  fill={look.hoodDark}
                />
                <ellipse
                  cx={50 + s * 42}
                  cy="56"
                  rx="4"
                  ry="7"
                  fill="none"
                  stroke="#39ff88"
                  strokeWidth="2"
                />
              </g>
            ))}
          </>
        )}
        {/* Capucha / casco */}
        <circle
          cx="50"
          cy="56"
          r="39"
          fill={`url(#${id}-hood)`}
          stroke={fox ? "none" : "#6b7ca3"}
          strokeWidth="1.5"
        />
        {!fox && (
          <path
            d="M50 18 L50 32"
            stroke="#39ff88"
            strokeWidth="2.6"
            fill="none"
            strokeLinecap="round"
          />
        )}
        {provider === "ollama" && (
          <>
            {/* Carita de zorro en la capucha */}
            <circle cx="40" cy="27" r="2.4" fill="#07080b" />
            <circle cx="60" cy="27" r="2.4" fill="#07080b" />
            <ellipse cx="50" cy="31" rx="3" ry="2" fill="#07080b" />
          </>
        )}
        {/* Borde del visor */}
        <circle
          cx="50"
          cy="60"
          r="28"
          fill="#07080b"
          stroke={look.rim}
          strokeWidth="4"
        />
      </svg>
      {/* Visor: el BoopFace original */}
      <span
        className="absolute"
        style={{
          left: "50%",
          top: "60%",
          width: visor,
          height: visor,
          transform: "translate(-50%, -50%)",
        }}
      >
        <boop-face
          ref={face}
          size={visor}
          eye-color={BASE_EYES[provider]}
          antenna="false"
          auto-sleep="0"
          aria-hidden
          style={{ display: "block", width: "100%", height: "100%" }}
        />
      </span>
    </span>
  )
}
