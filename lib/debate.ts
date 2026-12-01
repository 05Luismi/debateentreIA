import type { ChatMessage } from "@/lib/chat-types"
import { PERSONAS, isPersonaId, type PersonaId } from "@/lib/personas"
import { MAX_REPLY_CHARS } from "@/lib/limits"

export const DEBATE_ROUNDS = 5
/** Los dos contendientes, en orden de palabra. */
export const DEBATERS: PersonaId[] = ["agora", "ferran"]
/** Interviene al final de cada ronda, después de los dos contendientes. */
export const MEDIATOR: PersonaId = "iris"
/** Orden de palabra dentro de cada ronda. */
export const DEBATE_ORDER: PersonaId[] = [...DEBATERS, MEDIATOR]
export const DEBATE_TOTAL_TURNS = DEBATE_ROUNDS * DEBATE_ORDER.length
const MAX_WORDS = 90
const MAX_LINES = 15

export type DebateTurn = { persona: PersonaId; content: string }

export type DebateRequest = { topic: string; turns: DebateTurn[] }

const nameOf = (id: PersonaId) => PERSONAS.find((p) => p.id === id)!.name
const sideOf = (id: PersonaId) => PERSONAS.find((p) => p.id === id)!.description

/** Quién habla en el turno `index` (0-based). */
export function speakerAt(index: number): PersonaId {
  return DEBATE_ORDER[index % DEBATE_ORDER.length]
}

/** Ronda (1-based) del turno `index` (0-based). */
export function roundAt(index: number): number {
  return Math.floor(index / DEBATE_ORDER.length) + 1
}

/** Valida el cuerpo que llega del cliente. Devuelve un mensaje de error o null. */
export function validateDebate(debate: unknown): string | null {
  const d = debate as Partial<DebateRequest> | undefined
  if (!d || typeof d.topic !== "string" || !d.topic.trim()) return "debate.topic es requerido"
  if (d.topic.length > 2000) return "debate.topic es demasiado largo"
  if (!Array.isArray(d.turns)) return "debate.turns es requerido"
  if (d.turns.length >= DEBATE_TOTAL_TURNS) return "El debate ya terminó"
  const ok = d.turns.every(
    (t, i) =>
      isPersonaId(t?.persona) &&
      t.persona === speakerAt(i) &&
      typeof t.content === "string" &&
      t.content.length <= MAX_REPLY_CHARS
  )
  return ok ? null : "debate.turns no es válido"
}

const LENGTH_RULE = `- LÍMITE ESTRICTO: como máximo ${MAX_LINES} líneas y unas ${MAX_WORDS} palabras, en uno o dos párrafos cortos. Frases cortas y directas. Nada de listas ni títulos. Termina siempre la frase; nunca te quedes a medias.`

function debaterRules(me: PersonaId, round: number, isOpening: boolean): string {
  const rival = DEBATERS.find((p) => p !== me)!
  const isFinal = round === DEBATE_ROUNDS
  return `
---
CONTEXTO: estás en un debate público cara a cara contra ${nameOf(rival)}. El público ha propuesto el tema. Modera ${nameOf(MEDIATOR)}, una mediadora que intentará que lleguéis a un acuerdo.
Tú eres ${nameOf(me)} (${sideOf(me)}). Tu rival es ${nameOf(rival)} (${sideOf(rival)}). No te confundas de bando: defiendes SIEMPRE tu ideología.

REGLAS DEL DEBATE:
- Esta es tu intervención ${round} de ${DEBATE_ROUNDS}.
- Responde directamente a lo último que dijo ${nameOf(rival)} y defiende tu postura según tu personalidad. Si ${nameOf(MEDIATOR)} os propuso algo, puedes contestarle.
- Defiendes tus ideales a muerte: NUNCA te rindes, NUNCA le das la razón al rival, no concedes ni un punto y no muestras ninguna debilidad, duda ni arrepentimiento. Las propuestas de acuerdo de ${nameOf(MEDIATOR)} solo las aceptas si son claramente favorables a tu postura. Si te acorralan, contraatacas.
- En este debate los insultos están permitidos: puedes insultar, ridiculizar y despreciar a ${nameOf(rival)} sin cortarte. Ataca a la persona y a sus ideas, pero no a colectivos por su origen, religión, etnia, género u orientación sexual.
${LENGTH_RULE}
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.
${
  isFinal
    ? `- ESTA ES TU ÚLTIMA INTERVENCIÓN: da tu opinión final y un epílogo de cierre del debate, más firme que nunca y sin ceder nada. No hagas preguntas nuevas.`
    : isOpening
      ? `- Abres tú el debate: fija tu postura sobre el tema con contundencia.`
      : `- No cierres el debate todavía: quedan más intervenciones.`
}`
}

function mediatorRules(round: number): string {
  const [a, b] = DEBATERS
  const isFinal = round === DEBATE_ROUNDS
  return `
---
CONTEXTO: moderas un debate público entre ${nameOf(a)} (${sideOf(a)}) y ${nameOf(b)} (${sideOf(b)}). El público ha propuesto el tema. Intervienes al final de cada ronda, después de los dos.

REGLAS:
- Esta es tu intervención ${round} de ${DEBATE_ROUNDS}.
- Tu objetivo es que ${nameOf(a)} y ${nameOf(b)} lleguen a un acuerdo, aunque sea mínimo. Eres neutral: no das la razón a ninguno.
- Reformula sin insultos lo que ha dicho cada uno en esta ronda, señala algún punto en común y propón un compromiso concreto. Termina con una pregunta directa a los dos.
- Si se insultan, pide calma una sola vez y con brevedad; no sermonees.
${LENGTH_RULE}
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dicen los demás.
${
  isFinal
    ? `- ES EL CIERRE DEL DEBATE: haz balance final. Di con honestidad si ha habido acuerdo o no, resume los puntos en común que hayas encontrado y deja una propuesta de acuerdo final concreta. No hagas más preguntas.`
    : `- No cierres el debate todavía: quedan más rondas.`
}`
}

/**
 * Construye la conversación desde el punto de vista de quien habla ahora:
 * sus intervenciones son "assistant" y las de los demás llegan como "user" ("Nombre dice: …").
 */
export function buildDebateMessages(
  personaPrompt: string,
  { topic, turns }: DebateRequest
): ChatMessage[] {
  const me = speakerAt(turns.length)
  const round = roundAt(turns.length)
  const isMediator = me === MEDIATOR
  const isFinal = round === DEBATE_ROUNDS

  const rules = isMediator ? mediatorRules(round) : debaterRules(me, round, turns.length === 0)

  const messages: ChatMessage[] = [
    { role: "system", content: personaPrompt + rules },
    { role: "user", content: `Tema del debate propuesto por el público: "${topic.trim()}"` },
  ]

  for (const turn of turns) {
    const role = turn.persona === me ? "assistant" : "user"
    const content = role === "user" ? `${nameOf(turn.persona)} dice: ${turn.content}` : turn.content
    const last = messages[messages.length - 1]
    // Los modelos esperan turnos alternos: fusionamos mensajes "user" seguidos.
    if (last.role === role) last.content += `\n\n${content}`
    else messages.push({ role, content })
  }

  // Recordatorio al final: los modelos pequeños obedecen mejor lo último que leen.
  const closing = isMediator
    ? isFinal
      ? ". Es el balance final y tu propuesta de acuerdo"
      : ". Busca el acuerdo y termina con una pregunta a los dos"
    : isFinal
      ? ". Es tu opinión final y epílogo"
      : ""
  messages[messages.length - 1].content +=
    `\n\n(Responde como ${nameOf(me)}, en máximo ${MAX_LINES} líneas y unas ${MAX_WORDS} palabras${closing}.)`

  return messages
}

/**
 * Si la respuesta se cortó por el tope y quedó a medias,
 * la recorta en la última frase completa.
 */
export function trimToLastSentence(text: string): string {
  const t = text.trim()
  if (/[.!?…»")\]]$/.test(t)) return t
  const cut = Math.max(...[".", "!", "?", "…"].map((c) => t.lastIndexOf(c)))
  return cut > t.length * 0.4 ? t.slice(0, cut + 1) : t
}
