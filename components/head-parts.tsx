/**
 * Cabeza holográfica de malla (low-poly) en la que viven los ojos de BoopFace.
 *
 * Lienzo de 200 × 240: la cabeza va de y 18 (coronilla) a y 206 (barbilla) y el
 * cuello sigue hasta abajo. La línea de los ojos está en y 108; ahí se coloca
 * el componente BoopFace (con la cabeza transparente, solo sus ojos).
 *
 * El color sale de `currentColor` (variable --holo, que pinta bot-face.tsx según
 * el estado de ánimo). Las cejas se mueven con data-brows y los efectos con
 * data-steam, data-tears… (ver "Cabeza holográfica" en globals.css).
 */
import * as React from "react"

import type { Provider } from "@/lib/profiles"

/** Color de la malla en calma, por IA. */
export const HOLO: Record<Provider, string> = {
  openai: "#38f2c8",
  mistral: "#ff7a36",
  ollama: "#5b93ff",
}

/** Ojos casi blancos con un tinte de su color, como luz que sale de dentro. */
export const BASE_EYES: Record<Provider, string> = {
  openai: "#c9fff2",
  mistral: "#ffe0c4",
  ollama: "#d6e6ff",
}

/** Dónde va BoopFace (sus ojos) dentro del lienzo, en %. */
export const EYES_BOX = { left: 17.5, top: 18.33, width: 65, height: 54.17 }

// ---------------------------------------------------------------- malla

const CX = 100

/** Medio ancho de la cabeza a la altura y (silueta frontal). */
function halfWidth(y: number): number {
  if (y < 18 || y > 206) return 0
  if (y <= 96) {
    const t = (96 - y) / 78
    return 64 * Math.sqrt(Math.max(0, 1 - t * t))
  }
  // Mandíbula ancha que se cierra en una barbilla redondeada (no en punta).
  const t = (y - 96) / 110
  return 64 * Math.pow(1 - Math.pow(t, 2.4), 0.62) * (1 - 0.14 * t)
}

/** Generador pseudoaleatorio con semilla: la malla sale igual en servidor y cliente. */
function rng(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Pt = { x: number; y: number }
type Mesh = {
  silhouette: string
  points: Pt[]
  edges: [Pt, Pt][]
  facets: { d: string; o: number }[]
}

const r1 = (n: number) => Math.round(n * 10) / 10

function buildMesh(seed: number): Mesh {
  const rand = rng(seed)
  // Filas de puntos en celosía triangular, recortadas a la silueta.
  const rows: Pt[][] = []
  for (let y = 20; y <= 204; y += 12) {
    const hw = halfWidth(y)
    if (hw < 3) continue
    const offset = rows.length % 2 ? 6.5 : 0
    const row: Pt[] = [{ x: CX - hw, y }]
    for (let x = CX - 130 + offset; x <= CX + 130; x += 13) {
      if (Math.abs(x - CX) < hw - 5) {
        row.push({ x: x + (rand() - 0.5) * 5, y: y + (rand() - 0.5) * 5 })
      }
    }
    row.push({ x: CX + hw, y })
    rows.push(row)
  }

  const nearest = (row: Pt[], x: number) =>
    row.reduce((best, p) =>
      Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best
    )

  const edges: [Pt, Pt][] = []
  const facets: { d: string; o: number }[] = []
  const shade = (a: Pt, b: Pt, c: Pt) => {
    // Luz desde arriba a la izquierda: facetas más claras ahí, más oscuras en los bordes.
    const cx = (a.x + b.x + c.x) / 3
    const cy = (a.y + b.y + c.y) / 3
    const d = Math.hypot(cx - 82, cy - 78) / 150
    const edge = Math.abs(cx - CX) / Math.max(halfWidth(cy), 1)
    return Math.max(
      0.03,
      Math.min(0.42, 0.36 * (1 - d) - edge * 0.12 + rand() * 0.1)
    )
  }
  const tri = (a: Pt, b: Pt, c: Pt) =>
    facets.push({
      d: `M${r1(a.x)} ${r1(a.y)}L${r1(b.x)} ${r1(b.y)}L${r1(c.x)} ${r1(c.y)}Z`,
      o: Math.round(shade(a, b, c) * 100) / 100,
    })

  rows.forEach((row, r) => {
    for (let i = 0; i < row.length - 1; i++) edges.push([row[i], row[i + 1]])
    const next = rows[r + 1]
    if (!next) return
    for (const p of row) edges.push([p, nearest(next, p.x)])
    for (const q of next) edges.push([q, nearest(row, q.x)])
    for (let i = 0; i < row.length - 1; i++) {
      tri(row[i], row[i + 1], nearest(next, (row[i].x + row[i + 1].x) / 2))
    }
    for (let i = 0; i < next.length - 1; i++) {
      tri(next[i], next[i + 1], nearest(row, (next[i].x + next[i + 1].x) / 2))
    }
  })

  const right: string[] = []
  const left: string[] = []
  for (let y = 18; y <= 206; y += 4) {
    const hw = halfWidth(y)
    right.push(`${r1(CX + hw)} ${y}`)
    left.unshift(`${r1(CX - hw)} ${y}`)
  }
  return {
    silhouette: `M${[...right, ...left].join("L")}Z`,
    points: rows.flat(),
    edges,
    facets,
  }
}

const SEED: Record<Provider, number> = { openai: 7, mistral: 19, ollama: 42 }
const MESHES = new Map<Provider, Mesh>()
function meshFor(provider: Provider): Mesh {
  let m = MESHES.get(provider)
  if (!m) MESHES.set(provider, (m = buildMesh(SEED[provider])))
  return m
}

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

/** Bocas en un lienzo de 40 × 24 (se colocan bajo la nariz). */
const MOUTHS: Record<MouthShape, React.ReactNode> = {
  rest: <path d="M10 12 Q20 15 30 12" className="line" />,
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

// ---------------------------------------------------------------- cabeza

export function HoloHead({
  provider,
  mouth,
}: {
  provider: Provider
  mouth: MouthShape
}) {
  const m = meshFor(provider)
  const id = React.useId().replace(/:/g, "")
  return (
    <svg
      viewBox="0 0 200 240"
      className="bf-holo absolute inset-0 size-full overflow-visible"
      aria-hidden
    >
      <defs>
        <clipPath id={`${id}-head`}>
          <path d={m.silhouette} />
        </clipPath>
        <radialGradient id={`${id}-glow`} cx="0.42" cy="0.35" r="0.65">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.45" />
          <stop offset="0.7" stopColor="currentColor" stopOpacity="0.1" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0.02" />
        </radialGradient>
        <linearGradient id={`${id}-scan`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset="0.5" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-neck`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.7" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Cuello que se desvanece */}
      <path
        d="M76 192 Q74 216 66 240 M124 192 Q126 216 134 240 M80 206 L120 206 M76 220 L124 220 M72 233 L128 233"
        stroke={`url(#${id}-neck)`}
        strokeWidth="1"
        fill="none"
      />
      {/* Orejas */}
      <path
        d="M37 98 Q26 100 28 116 Q30 128 39 128 M163 98 Q174 100 172 116 Q170 128 161 128"
        stroke="currentColor"
        strokeOpacity="0.6"
        strokeWidth="1.2"
        fill="currentColor"
        fillOpacity="0.08"
      />

      {/* Volumen: brillo general + facetas low-poly */}
      <path d={m.silhouette} fill={`url(#${id}-glow)`} />
      <g clipPath={`url(#${id}-head)`}>
        {m.facets.map((f, i) => (
          <path key={i} d={f.d} fill="currentColor" fillOpacity={f.o} />
        ))}
        {/* Malla */}
        <g stroke="currentColor" strokeOpacity="0.55" strokeWidth="0.55">
          {m.edges.map(([a, b], i) => (
            <line key={i} x1={r1(a.x)} y1={r1(a.y)} x2={r1(b.x)} y2={r1(b.y)} />
          ))}
        </g>
        {/* Línea de escaneo */}
        <rect
          className="bf-scan"
          x="0"
          y="-40"
          width="200"
          height="40"
          fill={`url(#${id}-scan)`}
        />
      </g>
      <path
        d={m.silhouette}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.9"
        strokeWidth="1.3"
      />

      {/* Nodos de la malla (algunos parpadean) */}
      <g fill="currentColor">
        {m.points.map((p, i) => (
          <circle
            key={i}
            cx={r1(p.x)}
            cy={r1(p.y)}
            r={i % 5 ? 0.9 : 1.5}
            className={i % 7 === 0 ? "bf-node" : undefined}
            style={
              i % 7 === 0
                ? { animationDelay: `${(i % 11) * -0.37}s` }
                : undefined
            }
          />
        ))}
      </g>

      {/* Rasgos: cuencas, nariz, pómulos */}
      <ellipse
        cx="78"
        cy="108"
        rx="19"
        ry="11"
        fill="#02040c"
        fillOpacity="0.55"
      />
      <ellipse
        cx="122"
        cy="108"
        rx="19"
        ry="11"
        fill="#02040c"
        fillOpacity="0.55"
      />
      <g
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M100 104 L97 140 L91 148 Q100 154 109 148 L103 140"
          strokeWidth="1.3"
          strokeOpacity="0.85"
        />
        <path
          d="M52 124 Q64 136 80 135 M148 124 Q136 136 120 135"
          strokeWidth="0.9"
          strokeOpacity="0.5"
        />
      </g>

      {/* Cejas (se mueven con data-brows) */}
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
      >
        <path className="bf-brow bf-brow-l" d="M63 91 Q78 85 93 90" />
        <path className="bf-brow bf-brow-r" d="M107 90 Q122 85 137 91" />
      </g>

      {/* Boca */}
      <g className="bf-mouth" transform="translate(80 158)">
        <g key={mouth} className="bf-mouth-shape">
          {MOUTHS[mouth]}
        </g>
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------- efectos

/** Efectos que se encienden con data-* en el contenedor: chispas, vena, sudor, lágrimas, destellos. */
export function HeadFx() {
  return (
    <>
      {/* Chispas de ira que salen de la cabeza */}
      {(["left", "right"] as const).map((side) => (
        <span key={side} aria-hidden className={`bf-steam bf-steam-${side}`}>
          <i />
          <i />
          <i />
        </span>
      ))}
      {/* Vena de enfado */}
      <svg viewBox="0 0 20 20" className="bf-vein" aria-hidden>
        <path d="M3 8 Q8 8 8 3 M12 3 Q12 8 17 8 M17 12 Q12 12 12 17 M8 17 Q8 12 3 12" />
      </svg>
      {/* Gota de sudor (nervios, desconfianza) */}
      <svg viewBox="0 0 12 18" className="bf-sweat" aria-hidden>
        <path d="M6 1 Q11 9 11 12 A5 5 0 0 1 1 12 Q1 9 6 1 Z" />
      </svg>
      {/* Lágrimas (tristeza) */}
      {(["left", "right"] as const).map((side) => (
        <span key={side} aria-hidden className={`bf-tear bf-tear-${side}`} />
      ))}
      {/* Destellos (alegría) */}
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
