/**
 * Piezas de la cara: el visor BoopFace original y lo que se dibuja encima.
 *
 * El visor mide VISOR_PX × VISOR_PX (el mismo lienzo de 240 × 240 que usa
 * BoopFace): cabeza negra redondeada y ojos en x 86 / 154, y 125. Encima van
 * las cejas y la boca de luz (color --eye) y los efectos que van pegados a la
 * cara (rubor, lágrimas, sudor, vena). Las cejas se mueven con data-brows y los
 * efectos con data-tears… (ver "Visor BoopFace" en globals.css).
 */
import * as React from "react"

import type { Provider } from "@/lib/profiles"

/** Color de las luces del personaje en calma, por IA. */
export const ACCENT: Record<Provider, string> = {
  openai: "#39ff88",
  mistral: "#ff7a36",
  ollama: "#5b93ff",
}

/** Ojos de la pantalla: verde (OpenAI), ámbar (Mistral), azul hielo (DeepSeek). */
export const BASE_EYES: Record<Provider, string> = {
  openai: "#46ff94",
  mistral: "#ffb347",
  ollama: "#bcd8ff",
}

/** Tamaño interno del visor en px (el 3D lo escala). */
export const VISOR_PX = 160

// ---------------------------------------------------------------- boca

export type MouthShape =
  | "rest"
  | "talk"
  | "smile"
  | "grin"
  | "frown"
  | "flat"
  | "wavy"
  | "grit"
  | "O"
  | "smirk"
  | "cat"
  | "hmm"

/** Bocas en un lienzo de 40 × 24. */
const MOUTHS: Record<MouthShape, React.ReactNode> = {
  rest: <path d="M12 12 Q20 15 28 12" className="line" />,
  talk: (
    <ellipse cx="20" cy="12" rx="8" ry="5" className="fill bf-mouth-talk" />
  ),
  smile: <path d="M8 9 Q20 21 32 9" className="line" />,
  grin: <path d="M7 7 Q20 25 33 7 Q20 11 7 7 Z" className="fill" />,
  frown: <path d="M10 17 Q20 6 30 17" className="line" />,
  flat: <path d="M11 13 L29 13" className="line" />,
  wavy: <path d="M6 13 q3.5 -5 7 0 t7 0 t7 0 t7 0" className="line" />,
  grit: (
    <>
      <rect x="8" y="6" width="24" height="12" rx="3" className="fill" />
      <path d="M14 6 V18 M20 6 V18 M26 6 V18 M8 12 H32" className="teeth" />
    </>
  ),
  O: <ellipse cx="20" cy="13" rx="6.5" ry="8" className="fill" />,
  smirk: <path d="M10 14 Q22 18 31 7" className="line" />,
  cat: <path d="M8 10 q6 7 12 0 q6 7 12 0" className="line" />,
  hmm: <path d="M12 14 L29 10" className="line" />,
}

/** Cejas y boca de luz sobre la pantalla del BoopFace (lienzo 240 × 240). */
export function VisorMarks({ mouth }: { mouth: MouthShape }) {
  return (
    <svg
      viewBox="0 0 240 240"
      className="bf-marks pointer-events-none absolute inset-0 size-full overflow-visible"
      aria-hidden
    >
      <g fill="none" strokeWidth="6" strokeLinecap="round">
        <path className="bf-brow bf-brow-l" d="M64 88 Q86 79 106 86" />
        <path className="bf-brow bf-brow-r" d="M134 86 Q154 79 176 88" />
      </g>
      <g className="bf-mouth" transform="translate(96 160) scale(1.2)">
        <g key={mouth} className="bf-mouth-shape">
          {MOUTHS[mouth]}
        </g>
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------- efectos

/** Efectos pegados a la cara (dentro del visor): rubor, lágrimas, sudor y vena. */
export function FaceFx({
  blushL,
  blushR,
}: {
  blushL: React.Ref<HTMLSpanElement>
  blushR: React.Ref<HTMLSpanElement>
}) {
  return (
    <>
      <span
        ref={blushL}
        aria-hidden
        className="bf-blush bf-blush-l"
        style={{ opacity: 0 }}
      />
      <span
        ref={blushR}
        aria-hidden
        className="bf-blush bf-blush-r"
        style={{ opacity: 0 }}
      />
      {/* Lágrimas (tristeza) */}
      {(["left", "right"] as const).map((side) => (
        <span key={side} aria-hidden className={`bf-tear bf-tear-${side}`} />
      ))}
      {/* Vena de enfado */}
      <svg viewBox="0 0 20 20" className="bf-vein" aria-hidden>
        <path d="M3 8 Q8 8 8 3 M12 3 Q12 8 17 8 M17 12 Q12 12 12 17 M8 17 Q8 12 3 12" />
      </svg>
      {/* Gota de sudor (nervios, desconfianza) */}
      <svg viewBox="0 0 12 18" className="bf-sweat" aria-hidden>
        <path d="M6 1 Q11 9 11 12 A5 5 0 0 1 1 12 Q1 9 6 1 Z" />
      </svg>
    </>
  )
}

/** Efectos alrededor de la cabeza: chispas de ira y destellos de alegría. */
export function HeadFx() {
  return (
    <>
      {(["left", "right"] as const).map((side) => (
        <span key={side} aria-hidden className={`bf-steam bf-steam-${side}`}>
          <i />
          <i />
          <i />
        </span>
      ))}
      {[0, 1, 2].map((i) => (
        <svg
          key={i}
          viewBox="0 0 20 20"
          className={`bf-sparkle bf-sparkle-${i}`}
          aria-hidden
        >
          <path d="M10 0 Q11 9 20 10 Q11 11 10 20 Q9 11 0 10 Q9 9 10 0 Z" />
        </svg>
      ))}
    </>
  )
}
