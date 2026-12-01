// Lógica del debate compartida por el servidor y el navegador:
// validación, nombres, reglas de cada turno, mensajes para el modelo y síntesis final.
import type { ChatMessage } from "@/lib/chat-types"
import {
  DEBATERS,
  DEBATE_ROUNDS,
  DEBATE_TOTAL_TURNS,
  MAX_QUESTION_CHARS,
  MAX_TURN_CHARS,
  MEDIATOR_NAME,
  PROFILE_IDS,
  getProfile,
  isProfileId,
  isSynthesisTurn,
  roundAt,
  speakerAt,
  type DebateState,
  type DebateTurn,
  type DebaterId,
  type ProfileId,
  type Provider,
} from "@/lib/profiles"
import { IRIS_PROMPT, getProfilePrompt } from "@/lib/prompts"

// Respuestas concisas: el límite se pide en el prompt y se refuerza con el tope de tokens.
export const DEBATER_WORDS = 50
export const MEDIATOR_WORDS = 45
export const REPLY_MAX_TOKENS = 180

export type DebateConfig = { question: string; profiles: Record<DebaterId, ProfileId> }

// ---------------------------------------------------------------- validación

/** Valida la pregunta y los perfiles. Se ejecuta ANTES de contactar con ningún modelo. */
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
    return { error: "Falta profiles: { ollama: <perfil>, openai: <perfil> }" }
  }
  const p = b.profiles as Record<string, unknown>
  const profiles = {} as Record<DebaterId, ProfileId>
  for (const debater of DEBATERS) {
    if (!isProfileId(p[debater])) {
      return {
        error: `Perfil desconocido para ${debater}: ${JSON.stringify(p[debater] ?? null)}. Perfiles válidos: ${PROFILE_IDS.join(", ")}`,
      }
    }
    profiles[debater] = p[debater] as ProfileId
  }
  return { question, profiles }
}

/**
 * Valida el estado que envía el cliente en cada turno y lo normaliza:
 * del cliente solo se acepta el TEXTO de cada turno; quién habla, la ronda
 * y el perfil se recalculan en el servidor.
 */
export function validateState(body: unknown): DebateState | { error: string } {
  const cfg = validateConfig(body)
  if ("error" in cfg) return cfg
  const turns = (body as { turns?: unknown }).turns
  if (!Array.isArray(turns)) return { error: "turns debe ser una lista" }
  if (turns.length >= DEBATE_TOTAL_TURNS) return { error: "El debate ya ha terminado" }

  const names = speakerNames(cfg.profiles)
  const clean: DebateTurn[] = []
  for (const [i, t] of turns.entries()) {
    const text = (t as { text?: unknown })?.text
    if (typeof text !== "string" || !text.trim() || text.length > MAX_TURN_CHARS) {
      return { error: `El turno ${i + 1} no es válido` }
    }
    clean.push(makeTurn(i, cfg.profiles, names, text.trim()))
  }
  return { ...cfg, turns: clean }
}

// ---------------------------------------------------------------- turnos

export function speakerNames(profiles: Record<DebaterId, ProfileId>): Record<Provider, string> {
  const same = profiles.ollama === profiles.openai
  return {
    ollama: getProfile(profiles.ollama).name + (same ? " (DeepSeek)" : ""),
    openai: getProfile(profiles.openai).name + (same ? " (OpenAI)" : ""),
    mistral: MEDIATOR_NAME,
  }
}

export function makeTurn(
  index: number,
  profiles: Record<DebaterId, ProfileId>,
  names: Record<Provider, string>,
  text: string
): DebateTurn {
  const provider = speakerAt(index)
  const mediator = provider === "mistral"
  return {
    index,
    round: roundAt(index),
    role: mediator ? "mediator" : "debater",
    provider,
    profile: mediator ? null : profiles[provider as DebaterId],
    speaker: names[provider],
    text,
  }
}

const LENGTH_RULE = (words: number) =>
  `- SÉ CONCISO: máximo ${words} palabras, un solo párrafo, sin listas ni títulos. Ve al grano y termina siempre la frase.`

function debaterRules(me: DebaterId, cfg: DebateConfig, names: Record<Provider, string>, index: number): string {
  const rival: DebaterId = me === "ollama" ? "openai" : "ollama"
  const round = roundAt(index)
  const isFinal = round === DEBATE_ROUNDS
  return `
---
CONTEXTO: debate público cara a cara contra ${names[rival]} (${getProfile(cfg.profiles[rival]).description}). El público ha propuesto la pregunta. Al final de cada ronda interviene ${MEDIATOR_NAME}, una mediadora que intenta que lleguéis a un acuerdo.
Tú eres ${names[me]} (${getProfile(cfg.profiles[me]).description}). Defiendes SIEMPRE tu postura según tu personalidad.

REGLAS:
- Ronda ${round} de ${DEBATE_ROUNDS}.
- ${index === 0 ? "Abres el debate: fija tu postura con contundencia." : `Responde a lo último que dijo ${names[rival]}. Si ${MEDIATOR_NAME} propuso un acuerdo, di si lo aceptas, lo rechazas o qué cambiarías.`}
- Puedes ceder en detalles si te conviene, pero no abandonas tu postura de fondo.
- No ataques a colectivos por su origen, religión, etnia, género u orientación sexual.
${LENGTH_RULE(DEBATER_WORDS)}
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.
${isFinal ? `- Última ronda: da tu conclusión y di con qué parte del acuerdo de ${MEDIATOR_NAME} te quedarías, si con alguna.` : "- No cierres el debate todavía."}`
}

function mediatorRules(cfg: DebateConfig, names: Record<Provider, string>, round: number): string {
  return `
---
CONTEXTO: moderas un debate público entre ${names.ollama} (${getProfile(cfg.profiles.ollama).description}) y ${names.openai} (${getProfile(cfg.profiles.openai).description}). Intervienes al final de cada ronda, después de los dos.

REGLAS:
- Ronda ${round} de ${DEBATE_ROUNDS}. Tu objetivo es que lleguen a un acuerdo, aunque sea mínimo. Eres neutral.
- Señala en una frase algo en lo que coinciden y propón UN compromiso concreto. Termina con una pregunta breve a los dos.
- Si se insultan, pide calma en pocas palabras; no sermonees.
${LENGTH_RULE(MEDIATOR_WORDS)}
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.`
}

/**
 * Mensajes para quien habla ahora (turno nº turns.length), con su personalidad como "system".
 * Sus turnos van como "assistant" y los de los demás como "user" ("Nombre dice: …").
 */
export function buildTurnMessages(state: DebateState): ChatMessage[] {
  const index = state.turns.length
  const me = speakerAt(index)
  const names = speakerNames(state.profiles)
  const system =
    me === "mistral"
      ? IRIS_PROMPT + mediatorRules(state, names, roundAt(index))
      : getProfilePrompt(state.profiles[me]) + debaterRules(me, state, names, index)

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: `Pregunta del debate propuesta por el público: "${state.question}"` },
  ]
  for (const t of state.turns) {
    const role = t.provider === me ? "assistant" : "user"
    const content = role === "user" ? `${t.speaker} dice: ${t.text}` : t.text
    const last = messages[messages.length - 1]
    // Los modelos esperan turnos alternos: se fusionan mensajes "user" seguidos.
    if (last.role === role) last.content += `\n\n${content}`
    else messages.push({ role, content })
  }
  // Recordatorio al final: los modelos obedecen mejor lo último que leen.
  const reminder =
    me === "mistral"
      ? `Responde como ${MEDIATOR_NAME}, en máximo ${MEDIATOR_WORDS} palabras: un punto común, un compromiso y una pregunta.`
      : `Responde como ${names[me]}, en máximo ${DEBATER_WORDS} palabras.`
  messages[messages.length - 1].content += `\n\n(${reminder})`
  return messages
}

// ---------------------------------------------------------------- síntesis final

/** Mensajes para el balance final de Iris: acuerdos, desacuerdos y cuestión abierta (JSON). */
export function buildSynthesisMessages(state: DebateState): ChatMessage[] {
  const names = speakerNames(state.profiles)
  const transcript = state.turns.map((t) => `[Ronda ${t.round}] ${t.speaker}: ${t.text}`).join("\n\n")
  return [
    {
      role: "system",
      content: `${IRIS_PROMPT}

---
TAREA ACTUAL: es el cierre del debate entre ${names.ollama} y ${names.openai}. Has intentado durante ${DEBATE_ROUNDS} rondas que lleguen a un acuerdo; ahora haces el balance final.
- Básate SOLO en las intervenciones transcritas; no inventes posturas ni datos.
- Responde ÚNICAMENTE con un objeto JSON con esta forma exacta:
  {"acuerdos": ["..."], "desacuerdos": ["..."], "cuestion_abierta": "..."}
- "acuerdos": puntos en los que ambos coinciden o que ambos aceptaron, aunque sea parcialmente (máx. 3 frases cortas). Si no hubo ninguno, lista vacía.
- "desacuerdos": los choques principales, diciendo qué defiende cada uno por su nombre (máx. 3 frases cortas).
- "cuestion_abierta": una sola pregunta breve que el debate deja sin resolver.
- Escribe en español y de forma concisa.`,
    },
    { role: "user", content: `Pregunta del debate: "${state.question}"\n\nTRANSCRIPCIÓN:\n\n${transcript}` },
  ]
}

/** Interpreta el JSON de la síntesis. Devuelve null si no tiene el formato pedido. */
export function parseSynthesis(
  raw: string
): { agreements: string[]; disagreements: string[]; openQuestion: string } | null {
  let data: { acuerdos?: unknown; desacuerdos?: unknown; cuestion_abierta?: unknown }
  try {
    const json = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)
    data = JSON.parse(json)
  } catch {
    return null
  }
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : null
  const agreements = list(data.acuerdos)
  const disagreements = list(data.desacuerdos)
  const openQuestion = typeof data.cuestion_abierta === "string" ? data.cuestion_abierta.trim() : ""
  if (!agreements || !disagreements || !openQuestion) return null
  return { agreements, disagreements, openQuestion }
}

// ---------------------------------------------------------------- utilidades

/** Limpia una respuesta: quita <think>, el prefijo "Nombre:" y la deja en la última frase completa. */
export function tidyReply(text: string, speaker: string): string {
  let t = text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/^[\s\S]*<\/think>/, "")
    .trim()
  const bare = t.replace(/^\*+/, "")
  if (bare.toLowerCase().startsWith(speaker.toLowerCase())) {
    const rest = bare.slice(speaker.length).replace(/^\*+/, "").trimStart()
    if (rest.startsWith(":")) t = rest.slice(1).trim()
  }
  if (t.length > MAX_TURN_CHARS) t = t.slice(0, MAX_TURN_CHARS)
  if (/[.!?…»")\]]$/.test(t)) return t
  const cut = Math.max(...[".", "!", "?", "…"].map((c) => t.lastIndexOf(c)))
  return cut > t.length * 0.4 ? t.slice(0, cut + 1) : t
}

export { isSynthesisTurn }
