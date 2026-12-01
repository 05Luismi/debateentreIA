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

export const MIN_ROUNDS = 1
export const MAX_ROUNDS = 3
export const DEFAULT_ROUNDS = 2
export const MAX_QUESTION_CHARS = 500

// ---- Forma de la respuesta JSON de /api/debate ----

export type DebateTurn = {
  index: number
  round: number
  provider: DebaterId
  model: string
  profile: ProfileId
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
