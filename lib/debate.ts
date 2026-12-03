// Lógica del debate compartida por el servidor y el navegador:
// validación, nombres, reglas de cada turno, mensajes para el modelo y síntesis final.
import type { ChatMessage } from "@/lib/chat-types"
import {
  EXPRESSION_IDS,
  FALLBACK_EXPRESSION,
  normalizeExpression,
  type Expression,
} from "@/lib/expressions"
import {
  DEBATERS,
  DEBATE_ROUNDS,
  DEBATE_TOTAL_TURNS,
  MAX_QUESTION_CHARS,
  MAX_TURN_CHARS,
  MEDIATOR_NAME,
  MODEL_ID,
  PROFILE_IDS,
  PROVIDER_LABEL,
  getProfile,
  isProfileId,
  roundAt,
  speakerAt,
  type DebateState,
  type DebateTurn,
  type DebaterId,
  type ProfileId,
  type WireTurn,
} from "@/lib/profiles"
import { IRIS_PROMPT, TURN_FORMAT, getProfilePrompt } from "@/lib/prompts"

// Respuestas concisas: el límite se pide en el prompt y se refuerza con el tope de tokens.
export const DEBATER_WORDS = 70
export const REPLY_MAX_TOKENS = 240

export type DebateConfig = {
  question: string
  profiles: Record<DebaterId, ProfileId>
}

// ---------------------------------------------------------------- validación

/** Valida la pregunta y los perfiles. Se ejecuta ANTES de contactar con ningún modelo. */
export function validateConfig(
  body: unknown
): DebateConfig | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "El cuerpo debe ser un objeto JSON" }
  }
  const b = body as { question?: unknown; profiles?: unknown }

  if (typeof b.question !== "string" || !b.question.trim()) {
    return { error: "La pregunta (question) no puede estar vacía" }
  }
  const question = b.question.trim()
  if (question.length > MAX_QUESTION_CHARS) {
    return {
      error: `La pregunta no puede superar ${MAX_QUESTION_CHARS} caracteres`,
    }
  }

  if (!b.profiles || typeof b.profiles !== "object") {
    return { error: "Falta profiles: { openai: <perfil>, mistral: <perfil> }" }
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
  if (turns.length >= DEBATE_TOTAL_TURNS)
    return { error: "El debate ya ha terminado" }

  const clean: DebateTurn[] = []
  for (const [i, t] of turns.entries()) {
    const text = (t as { text?: unknown })?.text
    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > MAX_TURN_CHARS
    ) {
      return { error: `El turno ${i + 1} no es válido` }
    }
    clean.push(makeTurn(i, cfg.profiles, text.trim()))
  }
  return { ...cfg, turns: clean }
}

// ---------------------------------------------------------------- turnos

/** "OpenAI (Escéptica)": nombre del participante con su personalidad. */
export function describeDebater(
  provider: DebaterId,
  profiles: Record<DebaterId, ProfileId>
): string {
  return `${PROVIDER_LABEL[provider]} (${getProfile(profiles[provider]).name})`
}

export function makeTurn(
  index: number,
  profiles: Record<DebaterId, ProfileId>,
  text: string,
  expresion: Expression = FALLBACK_EXPRESSION
): DebateTurn {
  const provider = speakerAt(index)
  return {
    index,
    round: roundAt(index),
    role: "debater",
    provider,
    profile: profiles[provider],
    speaker: PROVIDER_LABEL[provider],
    text,
    expresion,
  }
}

/**
 * Turno tal y como lo recibe la interfaz. El modelo solo genera `texto` y
 * `expresion`; `modelo` y `personalidad` los pone el servidor según la configuración.
 */
export function toWireTurn(turn: DebateTurn, expresionValida = true): WireTurn {
  return {
    modelo: MODEL_ID[turn.provider],
    personalidad: turn.profile,
    texto: turn.text,
    expresion: turn.expresion,
    expresionValida,
    index: turn.index,
    round: turn.round,
    speaker: turn.speaker,
  }
}

/**
 * Lee la salida de un participante: {"texto": "...", "expresion": "..."}.
 * Si el JSON no es válido se conserva el texto; si `expresion` falta o no está
 * en el catálogo, se usa "idle".
 */
export function parseTurnOutput(raw: string): {
  texto: string
  expresion: Expression
  valid: boolean
} {
  const clean = raw
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/^[\s\S]*<\/think>/, "")
    .trim()
  const start = clean.indexOf("{")
  const data = start >= 0 ? parseLoose(clean.slice(start)) : null
  if (data && typeof data.texto === "string") {
    return { texto: data.texto.trim(), ...normalizeExpression(data.expresion) }
  }
  // Sin JSON: todo es texto. Si el JSON está roto, se rescata el campo texto.
  const partial = start >= 0 ? extractTexto(clean.slice(start)) : null
  return {
    texto: (partial ?? clean).trim(),
    expresion: FALLBACK_EXPRESSION,
    valid: false,
  }
}

/** Valor (aunque esté incompleto) del campo "texto" de un JSON. */
function extractTexto(json: string): string | null {
  const m = /"texto"\s*:\s*"/.exec(json)
  if (!m) return null
  const reader = new TextoReader()
  return reader.feed(json.slice(m.index + m[0].length), true)
}

/**
 * Lee en streaming el contenido de una cadena JSON (sin la comilla inicial),
 * resolviendo los escapes. Devuelve el texto nuevo de cada trozo.
 */
export class TextoReader {
  private pending = ""
  done = false

  feed(chunk: string, final = false): string {
    if (this.done) return ""
    const s = this.pending + chunk
    this.pending = ""
    let out = ""
    let i = 0
    while (i < s.length) {
      const c = s[i]
      if (c === '"') {
        this.done = true
        return out
      }
      if (c !== "\\") {
        out += c
        i++
        continue
      }
      // Escape: hace falta el carácter siguiente (y 4 más para \uXXXX).
      const next = s[i + 1]
      if (next === undefined) break
      if (next === "u") {
        const hex = s.slice(i + 2, i + 6)
        if (hex.length < 4) break
        out += String.fromCharCode(parseInt(hex, 16) || 32)
        i += 6
        continue
      }
      out +=
        ({ n: "\n", t: "\t", r: "", b: "", f: "" } as Record<string, string>)[
          next
        ] ?? next
      i += 2
    }
    if (!final) this.pending = s.slice(i)
    return out
  }
}

/**
 * Extrae en streaming el campo "texto" de la salida JSON de un participante.
 * Si el modelo no responde en JSON, deja pasar el texto tal cual.
 */
export class TurnTextStreamer {
  private buffer = ""
  private mode: "unknown" | "json" | "plain" = "unknown"
  private reader: TextoReader | null = null
  /** Todo lo recibido, para el análisis final. */
  raw = ""

  feed(chunk: string): string {
    this.raw += chunk
    if (this.mode === "plain") return chunk
    this.buffer += chunk
    if (this.mode === "unknown") {
      const head = this.buffer
        .replace(/<think>[\s\S]*?<\/think>/g, "")
        .trimStart()
      if (!head || head.startsWith("<think>")) return ""
      if (!head.startsWith("{") && !head.startsWith("`")) {
        this.mode = "plain"
        return head
      }
      this.mode = "json"
    }
    if (!this.reader) {
      const m = /"texto"\s*:\s*"/.exec(this.buffer)
      if (!m) return ""
      this.reader = new TextoReader()
      return this.reader.feed(this.buffer.slice(m.index + m[0].length))
    }
    return this.reader.feed(chunk)
  }
}

function debaterRules(me: DebaterId, cfg: DebateConfig, index: number): string {
  const rival: DebaterId = me === "openai" ? "mistral" : "openai"
  const round = roundAt(index)
  const isFinal = round === DEBATE_ROUNDS
  return `
---
CONTEXTO: debates contra ${describeDebater(rival, cfg.profiles)}, cuya forma de argumentar es: ${getProfile(cfg.profiles[rival]).description} Al terminar, ${MEDIATOR_NAME}, la moderadora, resumirá acuerdos y desacuerdos.

REGLAS:
- Ronda ${round} de ${DEBATE_ROUNDS}.
- ${index === 0 ? "Abres el debate: fija tu postura con claridad." : `Responde a lo último que dijo ${PROVIDER_LABEL[rival]} y aporta algo nuevo.`}
- Argumenta SIEMPRE con tu personalidad; se tiene que notar.
- SÉ CONCISO: el texto tiene máximo ${DEBATER_WORDS} palabras, un solo párrafo, sin listas ni títulos. Termina siempre la frase.
- Elige la expresión según lo que dices en ESTA intervención (por ejemplo, wary si pones algo en duda, affirm si el otro te ha convencido).
- Habla solo tú: no escribas tu nombre como prefijo ni inventes lo que dice el otro participante.
${isFinal ? "- Última ronda: da tu conclusión y di en qué estarías dispuesto a ceder, si en algo." : "- No cierres el debate todavía."}

FORMATO: ${TURN_FORMAT}`
}

/**
 * Mensajes para quien habla ahora (turno nº turns.length), con su personalidad como "system".
 * Sus turnos van como "assistant" y los del rival como "user" ("Nombre dice: …").
 */
export function buildTurnMessages(state: DebateState): ChatMessage[] {
  const index = state.turns.length
  const me = speakerAt(index)
  const system =
    getProfilePrompt(state.profiles[me], PROVIDER_LABEL[me]) +
    debaterRules(me, state, index)

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    {
      role: "user",
      content: `Pregunta del debate propuesta por el público: "${state.question}"`,
    },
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
  messages[messages.length - 1].content +=
    `\n\n(Responde como ${describeDebater(me, state.profiles)}, en máximo ${DEBATER_WORDS} palabras, solo con el JSON {"texto": "...", "expresion": "..."}.)`
  return messages
}

// ---------------------------------------------------------------- síntesis final

/** Esquema JSON que se pide a DeepSeek (Ollama lo usa para forzar el formato). */
export const SYNTHESIS_SCHEMA = {
  type: "object",
  properties: {
    acuerdos: {
      type: "array",
      items: { type: "string", maxLength: 220 },
      maxItems: 3,
    },
    desacuerdos: {
      type: "array",
      items: { type: "string", maxLength: 260 },
      maxItems: 3,
    },
    cuestion_abierta: { type: "string", maxLength: 220 },
    expresion: { type: "string", enum: EXPRESSION_IDS },
  },
  required: ["acuerdos", "desacuerdos", "cuestion_abierta", "expresion"],
} as const

/** Mensajes para la conclusión de Iris: acuerdos, desacuerdos y cuestión abierta (JSON). */
export function buildSynthesisMessages(state: DebateState): ChatMessage[] {
  const transcript = state.turns
    .filter((t) => t.role === "debater")
    .map(
      (t) =>
        `[Ronda ${t.round}] ${describeDebater(t.provider as DebaterId, state.profiles)}: ${t.text}`
    )
    .join("\n\n")
  return [
    {
      role: "system",
      content: `${IRIS_PROMPT}

---
TAREA: el debate entre ${describeDebater("openai", state.profiles)} y ${describeDebater("mistral", state.profiles)} ha terminado tras ${DEBATE_ROUNDS} rondas. Haz la conclusión.
- Básate SOLO en las intervenciones transcritas; no inventes posturas ni datos.
- Responde ÚNICAMENTE con un objeto JSON con esta forma exacta:
  {"acuerdos": ["..."], "desacuerdos": ["..."], "cuestion_abierta": "...", "expresion": "..."}
- "acuerdos": puntos en los que ambos coinciden, aunque sea parcialmente (máx. 3 frases cortas). Si no hubo ninguno, lista vacía.
- "desacuerdos": los choques principales, diciendo qué defiende cada uno (OpenAI o Mistral) (máx. 3 frases cortas).
- "cuestion_abierta": UNA sola pregunta, de menos de 25 palabras, que el debate deja sin resolver. No encadenes varias preguntas.
- "expresion": la expresión de tu avatar al presentar la conclusión, uno de los valores del catálogo (ver EXPRESIÓN).
- Escribe en español y de forma concisa.`,
    },
    {
      role: "user",
      content: `Pregunta del debate: "${state.question}"\n\nTRANSCRIPCIÓN:\n\n${transcript}`,
    },
  ]
}

/** Interpreta el JSON de la síntesis. Devuelve null si no tiene el formato pedido. */
export function parseSynthesis(raw: string): {
  agreements: string[]
  disagreements: string[]
  openQuestion: string
  expresion: Expression
  expresionValida: boolean
} | null {
  const clean = raw
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/^[\s\S]*<\/think>/, "")
  const json = clean.slice(clean.indexOf("{"))
  const parsed = parseLoose(json)
  if (!parsed) return null
  const data = parsed as {
    acuerdos?: unknown
    desacuerdos?: unknown
    cuestion_abierta?: unknown
    expresion?: unknown
  }
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === "string" && !!x.trim())
          .map((x) => x.trim())
      : null
  const agreements = list(data.acuerdos)
  const disagreements = list(data.desacuerdos)
  const openQuestion =
    typeof data.cuestion_abierta === "string"
      ? firstQuestion(data.cuestion_abierta)
      : ""
  if (!agreements || !disagreements || !openQuestion) return null
  // Si la expresión falta o no está en el catálogo se conserva la conclusión y se usa "idle".
  const { expresion, valid } = normalizeExpression(data.expresion)
  return {
    agreements,
    disagreements,
    openQuestion,
    expresion,
    expresionValida: valid,
  }
}

/**
 * JSON.parse tolerante: si el modelo se quedó sin tokens y el JSON está cortado,
 * prueba a cerrarlo (comillas, lista y objeto) antes de darlo por perdido.
 */
function parseLoose(json: string): Record<string, unknown> | null {
  const end = json.lastIndexOf("}")
  const attempts = [
    end > 0 ? json.slice(0, end + 1) : "",
    json + '"}',
    json + '"]}',
    json + "]}",
    json + "}",
  ]
  for (const a of attempts) {
    if (!a) continue
    try {
      const v = JSON.parse(a)
      if (v && typeof v === "object") return v as Record<string, unknown>
    } catch {
      // siguiente intento
    }
  }
  return null
}

/** Se queda con la primera pregunta completa (los modelos pequeños a veces encadenan varias). */
function firstQuestion(text: string): string {
  const t = text.trim()
  const end = t.indexOf("?")
  return end > 0 ? t.slice(0, end + 1) : t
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
    const rest = bare
      .slice(speaker.length)
      .replace(/^\*+/, "")
      .replace(/^\s*\([^)]*\)/, "")
      .trimStart()
    if (rest.startsWith(":")) t = rest.slice(1).trim()
  }
  if (t.length > MAX_TURN_CHARS) t = t.slice(0, MAX_TURN_CHARS)
  if (/[.!?…»")\]]$/.test(t)) return t
  const cut = Math.max(...[".", "!", "?", "…"].map((c) => t.lastIndexOf(c)))
  return cut > t.length * 0.4 ? t.slice(0, cut + 1) : t
}
