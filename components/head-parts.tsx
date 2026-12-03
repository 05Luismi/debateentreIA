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
  // Emociones fuertes
  | "shout"
  | "snarl"
  | "sob"
  | "pout"
  | "laugh"
  | "chatter"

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
  // Grito: boca muy abierta y cuadrada, con dientes arriba (se abre y cierra sola).
  shout: (
    <g className="bf-mouth-shout">
      <path d="M5 4 Q20 1 35 4 L31 23 Q20 26 9 23 Z" className="fill" />
      <path d="M8 6.5 H32" className="teeth" />
      <path d="M13 19 Q20 15 27 19" className="tongue" />
    </g>
  ),
  // Rabia contenida: dientes apretados en zigzag.
  snarl: (
    <>
      <path d="M5 9 L35 9 L35 16 L5 16 Z" className="fill" />
      <path
        d="M5 12.5 L9 9.5 L13 15.5 L17 9.5 L21 15.5 L25 9.5 L29 15.5 L33 9.5 L35 12"
        className="teeth"
      />
    </>
  ),
  // Sollozo: boca temblorosa abierta hacia abajo.
  sob: (
    <g className="bf-mouth-sob">
      <path d="M9 19 Q11 8 20 8 Q29 8 31 19 Q20 15 9 19 Z" className="fill" />
    </g>
  ),
  // Puchero de decepción: arco hacia abajo pequeño y caído a un lado.
  pout: <path d="M13 17 Q20 11 27 15" className="line" />,
  // Carcajada: boca grande que rebota.
  laugh: (
    <g className="bf-mouth-laugh">
      <path d="M5 6 Q20 6 35 6 Q33 24 20 24 Q7 24 5 6 Z" className="fill" />
      <path d="M12 19 Q20 15 28 19" className="tongue" />
    </g>
  ),
  // Nervios: dientes que castañetean.
  chatter: (
    <g className="bf-mouth-chatter">
      <rect x="9" y="8" width="22" height="9" rx="3" className="fill" />
      <path
        d="M9 12.5 H31 M14.5 8 V17 M20 8 V17 M25.5 8 V17"
        className="teeth"
      />
    </g>
  ),
}

/** Cejas y boca de luz sobre la pantalla del BoopFace (lienzo 240 × 240). */
export function VisorMarks({ mouth }: { mouth: MouthShape }) {
  return (
    <svg
      viewBox="0 0 240 240"
      className="bf-marks pointer-events-none absolute inset-0 size-full overflow-visible"
      aria-hidden
    >
      {/* Párpados de luz: van debajo de las cejas; se cierran por arriba (ira) o se caen hacia fuera (pena) */}
      <g className="bf-lids">
        <path
          className="bf-lid bf-lid-l"
          d="M56 70 H118 V104 Q87 92 56 104 Z"
        />
        <path
          className="bf-lid bf-lid-r"
          d="M122 70 H184 V104 Q153 92 122 104 Z"
        />
      </g>
      <g fill="none" strokeWidth="6" strokeLinecap="round">
        <path className="bf-brow bf-brow-l" d="M64 88 Q86 79 106 86" />
        <path className="bf-brow bf-brow-r" d="M134 86 Q154 79 176 88" />
      </g>
      {/* Ríos de lágrimas (llanto) */}
      <g
        className="bf-streams"
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
      >
        <path d="M84 140 Q80 170 86 205" />
        <path d="M156 140 Q160 170 154 205" />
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

/** Efectos pegados a la cara (dentro de la pantalla): rubor, lágrimas, sudor y vena. */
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
      {/* Brillo del cristal de la pantalla y tinte del estado de ánimo */}
      <span aria-hidden className="bf-tint" />
      <span aria-hidden className="bf-glass" />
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
