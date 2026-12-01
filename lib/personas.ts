// Catálogo de personas (sin los prompts): seguro para usarlo en el cliente.
// `endpoint` indica qué IA da voz a cada persona.
export const PERSONAS = [
  {
    id: "agora",
    name: "Ágora",
    description: "Izquierda · mexicano, cínico y provocador",
    provider: "Ollama · DeepSeek",
    endpoint: "/api/ollama",
  },
  {
    id: "ferran",
    name: "Ferrán",
    description: "Derecha · radical, autoritario, de mano dura",
    provider: "OpenAI",
    endpoint: "/api/openai",
  },
  {
    id: "iris",
    name: "Iris",
    description: "Mediadora · busca el acuerdo entre ambos",
    provider: "Mistral",
    endpoint: "/api/mistral",
  },
] as const

export type PersonaId = (typeof PERSONAS)[number]["id"]

export const DEFAULT_PERSONA: PersonaId = "agora"

export function isPersonaId(value: unknown): value is PersonaId {
  return PERSONAS.some((p) => p.id === value)
}

export function getPersona(id: PersonaId) {
  return PERSONAS.find((p) => p.id === id)!
}
