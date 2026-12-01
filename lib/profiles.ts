// Catálogo de personalidades SIN los prompts: se puede importar desde el cliente.
// Los prompts completos viven en lib/server/prompts.ts y solo los usa el servidor.
export const PROFILES = [
  {
    id: "agora",
    name: "Ágora",
    description: "Izquierda · mexicano, cínico y provocador",
  },
  {
    id: "ferran",
    name: "Ferrán",
    description: "Derecha · radical, autoritario, de mano dura",
  },
  {
    id: "clara",
    name: "Clara",
    description: "Centro · técnica, pragmática, habla con datos",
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

/** Los dos proveedores que debaten, en orden de palabra. */
export const DEBATERS = ["openai", "mistral"] as const
export type DebaterId = (typeof DEBATERS)[number]

export const PROVIDER_LABEL: Record<DebaterId | "ollama", string> = {
  openai: "OpenAI",
  mistral: "Mistral",
  ollama: "DeepSeek (Ollama)",
}

export const DEFAULT_PROFILES: Record<DebaterId, ProfileId> = {
  openai: "ferran",
  mistral: "agora",
}

/** Rondas fijas: en cada una hablan OpenAI, Mistral y la mediadora DeepSeek. */
export const DEBATE_ROUNDS = 5
export const MAX_QUESTION_CHARS = 500
export const MEDIATOR_NAME = "Iris"

// ---- Forma de la respuesta JSON de /api/debate ----

export type SpeakerProvider = DebaterId | "ollama"

export type DebateTurn = {
  index: number
  round: number
  /** "debater" = OpenAI o Mistral; "mediator" = DeepSeek intentando el acuerdo. */
  role: "debater" | "mediator"
  provider: SpeakerProvider
  model: string
  profile: ProfileId | null
  speaker: string
  text: string
}

export type Moderation = {
  provider: "ollama"
  model: string
  speaker: string
  agreements: string[]
  disagreements: string[]
  openQuestion: string
}

export type FailedStage = "validation" | "openai" | "mistral" | "ollama" | "server"

export type DebateSuccess = {
  ok: true
  id: string
  question: string
  rounds: number
  participants: { provider: DebaterId; model: string; profile: ProfileId; speaker: string }[]
  turns: DebateTurn[]
  moderation: Moderation
  durationMs: number
}

export type DebateFailure = {
  ok: false
  id?: string
  error: { stage: FailedStage; kind: string; message: string }
  turns?: DebateTurn[]
}

export type DebateResponse = DebateSuccess | DebateFailure

/** Eventos NDJSON de /api/debate?stream=1 (para ver el debate en directo). */
export type DebateEvent =
  | { type: "speaking"; provider: SpeakerProvider; round: number; synthesis?: boolean }
  | { type: "turn"; turn: DebateTurn }
  | { type: "done"; result: DebateSuccess }
  | { type: "error"; failure: DebateFailure }
