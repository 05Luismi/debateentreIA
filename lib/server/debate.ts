// SOLO SERVIDOR: valida la configuración, genera el debate y la mediación.
//
// Cada ronda: OpenAI → Mistral → DeepSeek (mediadora, intenta acercar posturas).
// En la última ronda la mediadora cierra con la síntesis: acuerdos, desacuerdos y cuestión abierta.
import type { ChatMessage } from "@/lib/chat-types"
import {
  DEBATERS,
  DEBATE_ROUNDS,
  MAX_QUESTION_CHARS,
  MEDIATOR_NAME,
  PROFILE_IDS,
  PROVIDER_LABEL,
  getProfile,
  isProfileId,
  type DebateEvent,
  type DebateTurn,
  type DebaterId,
  type Moderation,
  type ProfileId,
  type SpeakerProvider,
} from "@/lib/profiles"
import { MODERATOR_PROMPT, getProfilePrompt } from "@/lib/server/prompts"
import {
  CONFIG,
  ProviderError,
  chatCompletion,
  checkOllama,
  ollamaJson,
  ollamaText,
} from "@/lib/server/providers"

// Respuestas concisas: el límite se pide en el prompt y se refuerza con el tope de tokens.
const DEBATER_WORDS = 50
const MEDIATOR_WORDS = 45
const DEBATER_MAX_TOKENS = 160
const MAX_TURN_CHARS = 600

export type DebateConfig = {
  question: string
  profiles: Record<DebaterId, ProfileId>
}

/**
 * Valida el cuerpo de la petición. Se ejecuta ANTES de contactar con ningún modelo.
 * Devuelve la configuración normalizada o un mensaje de error.
 */
export function validateConfig(body: unknown): DebateConfig | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "El cuerpo debe ser un objeto JSON" }
  }
  const b = body as { question?: unknown; profiles?: unknown }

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

  return { question, profiles }
}

/** Nombre visible de cada participante; si ambos eligen el mismo perfil se añade el proveedor. */
function speakerNames(profiles: Record<DebaterId, ProfileId>): Record<SpeakerProvider, string> {
  const same = profiles.openai === profiles.mistral
  return {
    openai: getProfile(profiles.openai).name + (same ? " (OpenAI)" : ""),
    mistral: getProfile(profiles.mistral).name + (same ? " (Mistral)" : ""),
    ollama: MEDIATOR_NAME,
  }
}

type Names = Record<SpeakerProvider, string>

const LENGTH_RULE = (words: number) =>
  `- SÉ CONCISO: máximo ${words} palabras, un solo párrafo, sin listas ni títulos. Ve al grano y termina siempre la frase.`

/** Instrucciones del turno de un contendiente, que se añaden al prompt de su personalidad. */
function debaterRules(me: DebaterId, cfg: DebateConfig, names: Names, round: number): string {
  const rival: DebaterId = me === "openai" ? "mistral" : "openai"
  const isOpening = round === 1 && me === DEBATERS[0]
  const isFinal = round === DEBATE_ROUNDS
  return `
---
CONTEXTO: debate público cara a cara contra ${names[rival]} (${getProfile(cfg.profiles[rival]).description}). Al final de cada ronda interviene ${MEDIATOR_NAME}, una mediadora que intenta que lleguéis a un acuerdo.
Tú eres ${names[me]} (${getProfile(cfg.profiles[me]).description}). Defiendes tu postura según tu personalidad.

REGLAS:
- Ronda ${round} de ${DEBATE_ROUNDS}.
- ${isOpening ? "Abres el debate: fija tu postura con claridad." : `Responde a lo último que dijo ${names[rival]}. Si ${MEDIATOR_NAME} propuso un acuerdo, di si lo aceptas, lo rechazas o qué cambiarías.`}
- Puedes ceder en detalles si te conviene, pero no abandones tu postura de fondo.
- No ataques a colectivos por su origen, religión, etnia, género u orientación sexual.
${LENGTH_RULE(DEBATER_WORDS)}
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.
${isFinal ? "- Última ronda: da tu conclusión y di con qué parte del acuerdo propuesto te quedarías, si con alguna." : ""}`
}

/** Instrucciones de la mediadora para su intervención de texto (rondas 1 a 4). */
function mediatorRules(cfg: DebateConfig, names: Names, round: number): string {
  return `
---
CONTEXTO: moderas un debate entre ${names.openai} (${getProfile(cfg.profiles.openai).description}) y ${names.mistral} (${getProfile(cfg.profiles.mistral).description}). Intervienes al final de cada ronda.

REGLAS:
- Ronda ${round} de ${DEBATE_ROUNDS}. Tu objetivo es que lleguen a un acuerdo, aunque sea mínimo. Eres neutral.
- Señala en una frase algo en lo que coinciden y propón UN compromiso concreto. Termina con una pregunta breve a los dos.
- Si se insultan, pide calma en pocas palabras.
${LENGTH_RULE(MEDIATOR_WORDS)}
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.`
}

/**
 * Mensajes desde el punto de vista de quien habla: sus turnos son "assistant"
 * y los de los demás llegan como "user" ("Nombre dice: …"), con la pregunta al inicio.
 */
function buildMessages(me: SpeakerProvider, system: string, cfg: DebateConfig, turns: DebateTurn[], reminder: string): ChatMessage[] {
  const messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: `Pregunta del debate: "${cfg.question}"` },
  ]
  for (const t of turns) {
    const role = t.provider === me ? "assistant" : "user"
    const content = role === "user" ? `${t.speaker} dice: ${t.text}` : t.text
    const last = messages[messages.length - 1]
    // Los modelos esperan turnos alternos: se fusionan mensajes "user" seguidos.
    if (last.role === role) last.content += `\n\n${content}`
    else messages.push({ role, content })
  }
  // Recordatorio al final: los modelos obedecen mejor lo último que leen.
  messages[messages.length - 1].content += `\n\n(${reminder})`
  return messages
}

/** Recorta a la última frase completa si el texto se cortó o es demasiado largo. */
function tidy(text: string, speaker: string): string {
  let t = text.trim()
  // Quita "Nombre:" (o "**Nombre**:") si el modelo se lo antepone.
  const bare = t.replace(/^\*+/, "")
  if (bare.toLowerCase().startsWith(speaker.toLowerCase())) {
    const rest = bare.slice(speaker.length).replace(/^\*+/, "")
    if (rest.trimStart().startsWith(":")) t = rest.trimStart().slice(1).trim()
  }
  if (t.length > MAX_TURN_CHARS) t = t.slice(0, MAX_TURN_CHARS)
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

/** Cierre de la mediadora: síntesis estructurada de todo el debate. */
async function synthesize(
  cfg: DebateConfig,
  names: Names,
  turns: DebateTurn[],
  requestId: string,
  signal?: AbortSignal
): Promise<Moderation> {
  const transcript = turns.map((t) => `[Ronda ${t.round}] ${t.speaker}: ${t.text}`).join("\n\n")
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${MODERATOR_PROMPT}

---
TAREA ACTUAL: es el cierre del debate entre ${names.openai} y ${names.mistral}. Has intentado durante ${DEBATE_ROUNDS} rondas que lleguen a un acuerdo; ahora haces el balance final.
- Básate SOLO en las intervenciones transcritas; no inventes posturas ni datos.
- "acuerdos": puntos en los que ambos coinciden o que ambos aceptaron, aunque sea parcialmente (máx. 3 frases cortas). Si no hubo ninguno, lista vacía.
- "desacuerdos": los choques principales, diciendo qué defiende cada uno por su nombre (máx. 3 frases cortas).
- "cuestion_abierta": una sola pregunta breve que el debate deja sin resolver.
- Escribe en español, de forma concisa, y responde únicamente con el JSON pedido.`,
    },
    { role: "user", content: `Pregunta del debate: "${cfg.question}"\n\nTRANSCRIPCIÓN:\n\n${transcript}` },
  ]

  // Un reintento si el modelo local devuelve algo que no cumple el formato.
  let lastError: ProviderError | undefined
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const data = (await ollamaJson(messages, MODERATION_SCHEMA, {
        requestId,
        detail: `ronda ${DEBATE_ROUNDS} · síntesis final de la mediadora (intento ${attempt})`,
        signal,
      })) as { acuerdos?: unknown; desacuerdos?: unknown; cuestion_abierta?: unknown }

      const list = (v: unknown) =>
        Array.isArray(v)
          ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim())
          : null
      const agreements = list(data.acuerdos)
      const disagreements = list(data.desacuerdos)
      const openQuestion = typeof data.cuestion_abierta === "string" ? data.cuestion_abierta.trim() : ""
      if (!agreements || !disagreements || !openQuestion) {
        throw new ProviderError("ollama", "invalid", "La síntesis de DeepSeek no tiene acuerdos, desacuerdos y cuestión abierta")
      }
      return {
        provider: "ollama",
        model: CONFIG.ollama.model,
        speaker: `${MEDIATOR_NAME} · mediadora (${PROVIDER_LABEL.ollama})`,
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

/**
 * Ejecuta el debate completo. `onEvent` (opcional) recibe cada turno según se genera,
 * para que la interfaz pueda mostrarlo en directo.
 */
export async function runDebate(
  cfg: DebateConfig,
  requestId: string,
  signal?: AbortSignal,
  onEvent?: (event: DebateEvent) => void
) {
  const names = speakerNames(cfg.profiles)
  const turns: DebateTurn[] = []

  const push = (turn: Omit<DebateTurn, "index">) => {
    const t = { index: turns.length, ...turn }
    turns.push(t)
    onEvent?.({ type: "turn", turn: t })
  }

  try {
    // Si Ollama no está, se avisa antes de gastar llamadas a las APIs de pago.
    await checkOllama(requestId, signal)

    for (let round = 1; round <= DEBATE_ROUNDS; round++) {
      // 1) Los dos contendientes
      for (const provider of DEBATERS) {
        onEvent?.({ type: "speaking", provider, round })
        const messages = buildMessages(
          provider,
          getProfilePrompt(cfg.profiles[provider]) + debaterRules(provider, cfg, names, round),
          cfg,
          turns,
          `Responde como ${names[provider]}, en máximo ${DEBATER_WORDS} palabras.`
        )
        const { text } = await chatCompletion(provider, messages, {
          requestId,
          detail: `ronda ${round}/${DEBATE_ROUNDS} · perfil ${cfg.profiles[provider]}`,
          signal,
          maxTokens: DEBATER_MAX_TOKENS,
        })
        push({
          round,
          role: "debater",
          provider,
          model: CONFIG[provider].model,
          profile: cfg.profiles[provider],
          speaker: names[provider],
          text: tidy(text, names[provider]),
        })
      }

      // 2) La mediadora: intenta el acuerdo (rondas 1-4) o cierra con la síntesis (ronda 5)
      if (round < DEBATE_ROUNDS) {
        onEvent?.({ type: "speaking", provider: "ollama", round })
        const messages = buildMessages(
          "ollama",
          MODERATOR_PROMPT + mediatorRules(cfg, names, round),
          cfg,
          turns,
          `Responde como ${MEDIATOR_NAME}, en máximo ${MEDIATOR_WORDS} palabras: un punto común, un compromiso y una pregunta.`
        )
        const text = await ollamaText(messages, {
          requestId,
          detail: `ronda ${round}/${DEBATE_ROUNDS} · mediación`,
          signal,
        })
        push({
          round,
          role: "mediator",
          provider: "ollama",
          model: CONFIG.ollama.model,
          profile: null,
          speaker: MEDIATOR_NAME,
          text: tidy(text, MEDIATOR_NAME),
        })
      }
    }

    onEvent?.({ type: "speaking", provider: "ollama", round: DEBATE_ROUNDS, synthesis: true })
    const moderation = await synthesize(cfg, names, turns, requestId, signal)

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
