// Catálogo de personalidades, reparto de papeles y tipos compartidos por cliente y servidor.
//
// Reparto (como en el proyecto original):
//   - DeepSeek (Ollama)  → contendiente 1, por defecto Ágora  (lib/prompts/agora.ts)
//   - OpenAI             → contendiente 2, por defecto Ferrán (lib/prompts/ferran.ts)
//   - Mistral            → Iris, la mediadora                 (lib/prompts/iris.ts)

export const PROFILES = [
  { id: "agora", name: "Ágora", description: "Izquierda · mexicano, cínico y provocador" },
  { id: "ferran", name: "Ferrán", description: "Derecha · radical, autoritario, de mano dura" },
  { id: "clara", name: "Clara", description: "Centro · técnica, pragmática, habla con datos" },
] as const

export type ProfileId = (typeof PROFILES)[number]["id"]
export const PROFILE_IDS = PROFILES.map((p) => p.id) as ProfileId[]

export function isProfileId(value: unknown): value is ProfileId {
  return typeof value === "string" && PROFILES.some((p) => p.id === value)
}

export function getProfile(id: ProfileId) {
  return PROFILES.find((p) => p.id === id)!
}

export type Provider = "ollama" | "openai" | "mistral"

/** Los dos contendientes, en orden de palabra. */
export const DEBATERS = ["ollama", "openai"] as const
export type DebaterId = (typeof DEBATERS)[number]

/** La mediadora (Iris) habla a través de Mistral. */
export const MEDIATOR = "mistral" as const
export const MEDIATOR_NAME = "Iris"

export const PROVIDER_LABEL: Record<Provider, string> = {
  ollama: "DeepSeek · Ollama",
  openai: "OpenAI",
  mistral: "Mistral",
}

export const DEFAULT_PROFILES: Record<DebaterId, ProfileId> = {
  ollama: "agora",
  openai: "ferran",
}

/** Orden de palabra dentro de cada ronda. */
export const DEBATE_ORDER: Provider[] = [...DEBATERS, MEDIATOR]
export const DEBATE_ROUNDS = 5
/** 5 rondas × 3 turnos. El último turno de Iris es el balance final (síntesis). */
export const DEBATE_TOTAL_TURNS = DEBATE_ROUNDS * DEBATE_ORDER.length
export const MAX_QUESTION_CHARS = 500
export const MAX_TURN_CHARS = 700

/** Quién habla en el turno `index` (0-based). */
export function speakerAt(index: number): Provider {
  return DEBATE_ORDER[index % DEBATE_ORDER.length]
}

/** Ronda (1-based) del turno `index` (0-based). */
export function roundAt(index: number): number {
  return Math.floor(index / DEBATE_ORDER.length) + 1
}

/** El último turno es el balance final de la mediadora. */
export function isSynthesisTurn(index: number): boolean {
  return index === DEBATE_TOTAL_TURNS - 1
}

// ---- Tipos de datos ----

export type DebateTurn = {
  index: number
  round: number
  /** "debater" = DeepSeek u OpenAI; "mediator" = Iris (Mistral). */
  role: "debater" | "mediator"
  provider: Provider
  profile: ProfileId | null
  speaker: string
  text: string
}

/** Estado del debate que el cliente envía al servidor en cada turno. */
export type DebateState = {
  question: string
  profiles: Record<DebaterId, ProfileId>
  turns: DebateTurn[]
}

export type Moderation = {
  provider: "mistral"
  speaker: string
  agreements: string[]
  disagreements: string[]
  openQuestion: string
}

export type FailedStage = "validation" | "ollama" | "openai" | "mistral" | "server"

export type DebateError = { stage: FailedStage; kind: string; message: string }

export type DebateSuccess = {
  ok: true
  id: string
  question: string
  rounds: number
  participants: {
    provider: Provider
    role: "debater" | "mediator"
    profile: ProfileId | null
    speaker: string
    model: string
  }[]
  turns: DebateTurn[]
  moderation: Moderation
  durationMs: number
}

export type DebateFailure = {
  ok: false
  id?: string
  error: DebateError
  turns?: DebateTurn[]
}

export type DebateResponse = DebateSuccess | DebateFailure
