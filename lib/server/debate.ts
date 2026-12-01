// SOLO SERVIDOR: valida la configuración, genera el debate y pide la síntesis a la moderadora.
import type { ChatMessage } from "@/lib/chat-types"
import {
  DEBATERS,
  DEFAULT_ROUNDS,
  MAX_QUESTION_CHARS,
  MAX_ROUNDS,
  MIN_ROUNDS,
  PROFILE_IDS,
  PROVIDER_LABEL,
  getProfile,
  isProfileId,
  type DebateTurn,
  type DebaterId,
  type Moderation,
  type ProfileId,
} from "@/lib/profiles"
import { MODERATOR_PROMPT, getProfilePrompt } from "@/lib/server/prompts"
import {
  CONFIG,
  ProviderError,
  chatCompletion,
  checkOllama,
  ollamaJson,
} from "@/lib/server/providers"

const MAX_WORDS = 90
const MAX_REPLY_TOKENS = 320

export type DebateConfig = {
  question: string
  profiles: Record<DebaterId, ProfileId>
  rounds: number
}

/**
 * Valida el cuerpo de la petición. Se ejecuta ANTES de contactar con ningún modelo.
 * Devuelve la configuración normalizada o un mensaje de error.
 */
export function validateConfig(body: unknown): DebateConfig | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "El cuerpo debe ser un objeto JSON" }
  }
  const b = body as { question?: unknown; profiles?: unknown; rounds?: unknown }

  if (typeof b.question !== "string" || !b.question.trim()) {
    return { error: "La pregunta (question) no puede estar vacía" }
  }
  const question = b.question.trim()
  if (question.length > MAX_QUESTION_CHARS) {
    return { error: `La pregunta no puede superar ${MAX_QUESTION_CHARS} caracteres` }
  }

  if (!b.profiles || typeof b.profiles !== "object") {
    return { error: "Falta profiles: { openai: <perfil>, mistral: <perfil> }" }
  }
  const p = b.profiles as Record<string, unknown>
  const profiles = {} as Record<DebaterId, ProfileId>
  for (const debater of DEBATERS) {
    const value = p[debater]
    if (!isProfileId(value)) {
      return {
        error: `Perfil desconocido para ${debater}: ${JSON.stringify(value ?? null)}. Perfiles válidos: ${PROFILE_IDS.join(", ")}`,
      }
    }
    profiles[debater] = value
  }

  const rounds = b.rounds === undefined ? DEFAULT_ROUNDS : b.rounds
  if (!Number.isInteger(rounds) || (rounds as number) < MIN_ROUNDS || (rounds as number) > MAX_ROUNDS) {
    return { error: `rounds debe ser un entero entre ${MIN_ROUNDS} y ${MAX_ROUNDS}` }
  }

  return { question, profiles, rounds: rounds as number }
}

/** Nombre visible de cada participante; si ambos eligen el mismo perfil se añade el proveedor. */
function speakerNames(profiles: Record<DebaterId, ProfileId>): Record<DebaterId, string> {
  const same = profiles.openai === profiles.mistral
  return {
    openai: getProfile(profiles.openai).name + (same ? " (OpenAI)" : ""),
    mistral: getProfile(profiles.mistral).name + (same ? " (Mistral)" : ""),
  }
}

/** Instrucciones del turno que se añaden al prompt de la personalidad elegida. */
function turnRules(
  me: DebaterId,
  cfg: DebateConfig,
  names: Record<DebaterId, string>,
  round: number,
  isOpening: boolean
): string {
  const rival: DebaterId = me === "openai" ? "mistral" : "openai"
  const isFinal = round === cfg.rounds
  return `
---
CONTEXTO: participas en un debate público cara a cara contra ${names[rival]} (${getProfile(cfg.profiles[rival]).description}). Al terminar, una moderadora resumirá acuerdos y desacuerdos.
Tú eres ${names[me]} (${getProfile(cfg.profiles[me]).description}). Defiendes SIEMPRE tu postura según tu personalidad.

REGLAS:
- Esta es tu intervención ${round} de ${cfg.rounds}.
- ${isOpening ? "Abres tú el debate: fija tu postura sobre la pregunta con claridad." : `Responde directamente a lo último que dijo ${names[rival]} y rebate sus argumentos concretos.`}
- No ataques a colectivos por su origen, religión, etnia, género u orientación sexual.
- LÍMITE: unas ${MAX_WORDS} palabras, uno o dos párrafos cortos, sin listas ni títulos. Termina siempre la frase.
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.
${isFinal ? "- Es tu última intervención: cierra con tu conclusión, sin hacer preguntas nuevas." : "- No cierres el debate todavía."}`
}

/**
 * Mensajes desde el punto de vista de quien habla: sus turnos son "assistant"
 * y los del rival llegan como "user" ("Nombre dice: …"), con la pregunta al inicio.
 */
function buildMessages(
  me: DebaterId,
  cfg: DebateConfig,
  names: Record<DebaterId, string>,
  turns: DebateTurn[],
  round: number
): ChatMessage[] {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: getProfilePrompt(cfg.profiles[me]) + turnRules(me, cfg, names, round, turns.length === 0),
    },
    { role: "user", content: `Pregunta del debate: "${cfg.question}"` },
  ]
  for (const t of turns) {
    const role = t.provider === me ? "assistant" : "user"
    const content = role === "user" ? `${t.speaker} dice: ${t.text}` : t.text
    const last = messages[messages.length - 1]
    if (last.role === role) last.content += `\n\n${content}`
    else messages.push({ role, content })
  }
  messages[messages.length - 1].content += `\n\n(Responde como ${names[me]}, en unas ${MAX_WORDS} palabras.)`
  return messages
}

/** Si la respuesta se cortó por el tope de tokens, la recorta en la última frase completa. */
function trimToLastSentence(text: string): string {
  const t = text.trim()
  if (/[.!?…»")\]]$/.test(t)) return t
  const cut = Math.max(...[".", "!", "?", "…"].map((c) => t.lastIndexOf(c)))
  return cut > t.length * 0.4 ? t.slice(0, cut + 1) : t
}

const MODERATION_SCHEMA = {
  type: "object",
  properties: {
    acuerdos: { type: "array", items: { type: "string" } },
    desacuerdos: { type: "array", items: { type: "string" } },
    cuestion_abierta: { type: "string" },
  },
  required: ["acuerdos", "desacuerdos", "cuestion_abierta"],
}

async function moderate(
  cfg: DebateConfig,
  turns: DebateTurn[],
  requestId: string,
  signal?: AbortSignal
): Promise<Moderation> {
  const transcript = turns.map((t) => `[${t.index + 1}] ${t.speaker}: ${t.text}`).join("\n\n")
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${MODERATOR_PROMPT}

---
TAREA ACTUAL: el debate ya ha terminado. No intervienes en él: redactas la síntesis final.
- Básate SOLO en las intervenciones transcritas; no inventes posturas ni datos.
- "acuerdos": puntos en los que ambos coinciden, aunque sea parcialmente (2-4 frases breves). Si no hay ninguno, deja la lista vacía.
- "desacuerdos": los choques principales, indicando qué defiende cada uno por su nombre (2-4 frases breves).
- "cuestion_abierta": una sola pregunta que el debate deja sin resolver.
- Escribe en español y responde únicamente con el JSON pedido.`,
    },
    {
      role: "user",
      content: `Pregunta del debate: "${cfg.question}"\n\nTRANSCRIPCIÓN:\n\n${transcript}`,
    },
  ]

  // Un reintento si el modelo local devuelve algo que no cumple el formato.
  let lastError: ProviderError | undefined
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const data = (await ollamaJson(messages, MODERATION_SCHEMA, {
        requestId,
        detail: `síntesis de la moderadora (intento ${attempt})`,
        signal,
      })) as { acuerdos?: unknown; desacuerdos?: unknown; cuestion_abierta?: unknown }

      const list = (v: unknown) =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : null
      const agreements = list(data.acuerdos)
      const disagreements = list(data.desacuerdos)
      const openQuestion = typeof data.cuestion_abierta === "string" ? data.cuestion_abierta.trim() : ""
      if (!agreements || !disagreements || !openQuestion) {
        throw new ProviderError("ollama", "invalid", "La síntesis de DeepSeek no tiene acuerdos, desacuerdos y cuestión abierta")
      }
      return {
        provider: "ollama",
        model: CONFIG.ollama.model,
        speaker: `Moderadora · ${PROVIDER_LABEL.ollama}`,
        agreements,
        disagreements,
        openQuestion,
      }
    } catch (e) {
      if (!(e instanceof ProviderError) || e.kind !== "invalid") throw e
      lastError = e
    }
  }
  throw lastError!
}

export class DebateError extends Error {
  constructor(
    readonly failure: ProviderError,
    readonly turns: DebateTurn[]
  ) {
    super(failure.message)
  }
}

/** Ejecuta el debate completo: OpenAI y Mistral alternan turnos y DeepSeek modera al final. */
export async function runDebate(cfg: DebateConfig, requestId: string, signal?: AbortSignal) {
  const names = speakerNames(cfg.profiles)
  const turns: DebateTurn[] = []

  try {
    // Si Ollama no está, se avisa antes de gastar llamadas a las APIs de pago.
    await checkOllama(requestId, signal)

    for (let round = 1; round <= cfg.rounds; round++) {
      for (const provider of DEBATERS) {
        const messages = buildMessages(provider, cfg, names, turns, round)
        const { text, truncated } = await chatCompletion(provider, messages, {
          requestId,
          detail: `turno ${turns.length + 1} (ronda ${round}/${cfg.rounds}) · perfil ${cfg.profiles[provider]}`,
          signal,
          maxTokens: MAX_REPLY_TOKENS,
        })
        turns.push({
          index: turns.length,
          round,
          provider,
          model: CONFIG[provider].model,
          profile: cfg.profiles[provider],
          speaker: names[provider],
          text: truncated ? trimToLastSentence(text) : text,
        })
      }
    }

    const moderation = await moderate(cfg, turns, requestId, signal)
    return {
      participants: DEBATERS.map((provider) => ({
        provider,
        model: CONFIG[provider].model,
        profile: cfg.profiles[provider],
        speaker: names[provider],
      })),
      turns,
      moderation,
    }
  } catch (e) {
    if (e instanceof ProviderError) throw new DebateError(e, turns)
    throw e
  }
}
