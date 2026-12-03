import type { Expression } from "@/lib/expressions"

// Catálogo de personalidades, reparto de papeles y tipos compartidos por cliente y servidor.
//
// Reparto:
//   - OpenAI   → participante 1 (personalidad elegible)
//   - Mistral  → participante 2 (personalidad elegible)
//   - DeepSeek → Iris, la moderadora, ejecutada en local con Ollama. Al final del
//                debate presenta acuerdos, desacuerdos y una cuestión abierta.

/** Personalidades: cómo argumenta cada participante. El `id` es lo que viaja a la API. */
export const PROFILES = [
  {
    id: "analitica",
    name: "Analítica",
    description:
      "Divide el problema en partes y explica los supuestos de su argumento.",
  },
  {
    id: "esceptica",
    name: "Escéptica",
    description:
      "Cuestiona las afirmaciones, pide evidencias y busca contraejemplos.",
  },
  {
    id: "pragmatica",
    name: "Pragmática",
    description:
      "Propone soluciones aplicables y explica cómo llevarlas a la práctica.",
  },
  {
    id: "creativa",
    name: "Creativa",
    description:
      "Explora alternativas poco habituales y las ilustra con ejemplos.",
  },
  {
    id: "empatica",
    name: "Empática",
    description:
      "Examina cómo afectaría cada decisión a las personas implicadas.",
  },
  {
    id: "estratega",
    name: "Estratega",
    description:
      "Compara las consecuencias a corto y largo plazo y establece prioridades.",
  },
  {
    id: "pedagogica",
    name: "Pedagógica",
    description:
      "Explica las ideas con ejemplos sencillos y preguntas que ayudan a entenderlas.",
  },
  {
    id: "conciliadora",
    name: "Conciliadora",
    description:
      "Busca puntos en común y propone acuerdos entre posturas distintas.",
  },
] as const

export type ProfileId = (typeof PROFILES)[number]["id"]
export const PROFILE_IDS = PROFILES.map((p) => p.id) as ProfileId[]

export function isProfileId(value: unknown): value is ProfileId {
  return typeof value === "string" && PROFILES.some((p) => p.id === value)
}

export function getProfile(id: ProfileId) {
  return PROFILES.find((p) => p.id === id)!
}

export type Provider = "openai" | "mistral" | "ollama"

/** Los dos participantes, en orden de palabra. */
export const DEBATERS = ["openai", "mistral"] as const
export type DebaterId = (typeof DEBATERS)[number]

/** La moderadora (Iris) habla a través de DeepSeek en Ollama. */
export const MEDIATOR = "ollama" as const
export const MEDIATOR_NAME = "Iris"

/** Identificador público de cada modelo (campo `modelo` de cada turno). */
export const MODEL_ID: Record<Provider, "openai" | "mistral" | "deepseek"> = {
  openai: "openai",
  mistral: "mistral",
  ollama: "deepseek",
}
export type ModelId = (typeof MODEL_ID)[Provider]

/** Nombre con el que se identifica a cada participante. */
export const PROVIDER_LABEL: Record<Provider, string> = {
  openai: "OpenAI",
  mistral: "Mistral",
  ollama: "DeepSeek · Ollama",
}

export const DEFAULT_PROFILES: Record<DebaterId, ProfileId> = {
  openai: "analitica",
  mistral: "esceptica",
}

/** Orden de palabra dentro de cada ronda. */
export const DEBATE_ORDER: DebaterId[] = [...DEBATERS]
export const DEBATE_ROUNDS = 3
/** Intervenciones de los participantes (3 rondas × 2). La síntesis va aparte. */
export const DEBATE_TOTAL_TURNS = DEBATE_ROUNDS * DEBATE_ORDER.length
export const MAX_QUESTION_CHARS = 500
export const MAX_TURN_CHARS = 900

/** Quién habla en el turno `index` (0-based). */
export function speakerAt(index: number): DebaterId {
  return DEBATE_ORDER[index % DEBATE_ORDER.length]
}

/** Ronda (1-based) del turno `index` (0-based). */
export function roundAt(index: number): number {
  return Math.floor(index / DEBATE_ORDER.length) + 1
}

// ---- Tipos de datos ----

export type DebateTurn = {
  index: number
  round: number
  /** En un debate real solo intervienen los participantes; la moderadora habla en el modo de prueba. */
  role: "debater" | "moderator"
  provider: Provider
  /** Personalidad con la que argumenta (null para la moderadora). */
  profile: ProfileId | null
  /** Nombre visible: "OpenAI", "Mistral" o "Iris". */
  speaker: string
  text: string
  /** Expresión que ha elegido el modelo para esta intervención (validada en el servidor). */
  expresion: Expression
}

/** Turno tal y como lo entrega el servidor: el modelo genera texto y expresión; el servidor añade modelo y personalidad. */
export type WireTurn = {
  modelo: ModelId
  personalidad: ProfileId | null
  texto: string
  expresion: Expression
  /** true si el modelo devolvió una expresión del catálogo; false si se ha usado "idle". */
  expresionValida: boolean
  index: number
  round: number
  speaker: string
}

/** Eventos del streaming de /api/openai y /api/mistral (una línea JSON por evento). */
export type TurnEvent =
  { tipo: "delta"; texto: string } | { tipo: "turno"; turno: WireTurn }

/** Estado del debate que el cliente envía al servidor en cada turno. */
export type DebateState = {
  question: string
  profiles: Record<DebaterId, ProfileId>
  turns: DebateTurn[]
}

/** Conclusión de la moderadora. */
export type Moderation = {
  provider: "ollama"
  modelo: "deepseek"
  speaker: string
  /** Expresión que ha elegido DeepSeek para presentar la conclusión. */
  expresion: Expression
  agreements: string[]
  disagreements: string[]
  openQuestion: string
}

export type FailedStage =
  "validation" | "ollama" | "openai" | "mistral" | "server"

export type DebateError = { stage: FailedStage; kind: string; message: string }

export type DebateSuccess = {
  ok: true
  id: string
  question: string
  rounds: number
  participants: {
    provider: Provider
    role: "debater" | "moderator"
    profile: ProfileId | null
    speaker: string
    model: string
  }[]
  turns: WireTurn[]
  moderation: Moderation
  durationMs: number
}

export type DebateFailure = {
  ok: false
  id?: string
  error: DebateError
  turns?: WireTurn[]
}

export type DebateResponse = DebateSuccess | DebateFailure
