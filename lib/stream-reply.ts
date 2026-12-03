// SE EJECUTA EN EL NAVEGADOR.
//
// - OpenAI y Mistral (participantes): pasan por /api/openai y /api/mistral, porque sus
//   API keys no pueden llegar al navegador. Se les envía el identificador de cada perfil.
// - DeepSeek (Ollama, la moderadora): el navegador llama DIRECTAMENTE a Ollama. En Vercel la
//   ruta /api se ejecuta en los servidores de Vercel, donde "localhost" no es tu ordenador; el
//   navegador sí está en tu ordenador, así que puede llegar a http://localhost:11434.
//   Su respuesta se envía después a /api/moderation, que la valida en el servidor
//   (formato y expresión del catálogo) e identifica el modelo.
import { SYNTHESIS_SCHEMA, buildSynthesisMessages } from "@/lib/debate"
import {
  type DebateError,
  type DebateState,
  type DebaterId,
  type Moderation,
  type TurnEvent,
} from "@/lib/profiles"

export const OLLAMA_URL = (
  process.env.NEXT_PUBLIC_OLLAMA_URL || "http://localhost:11434"
).replace(/\/+$/, "")
export const OLLAMA_MODEL =
  process.env.NEXT_PUBLIC_OLLAMA_MODEL || "deepseek-r1:8b"
const OLLAMA_TIMEOUT_MS = 180_000

/** Error con la parte que ha fallado, para mostrarlo en la interfaz. */
export class ReplyError extends Error {
  constructor(readonly info: DebateError) {
    super(info.message)
    this.name = "ReplyError"
  }
}

const ollamaUnreachable = () =>
  new ReplyError({
    stage: "ollama",
    kind: "unavailable",
    message:
      `No se pudo conectar con Ollama en ${OLLAMA_URL}. Revisa: 1) que Ollama esté abierto en este ordenador; ` +
      `2) que OLLAMA_ORIGINS permita este dominio (${typeof window === "undefined" ? "tu web" : window.location.origin}); ` +
      `3) que tu navegador permita acceder a la red local (Safari lo bloquea).`,
  })

/** Comprueba desde el navegador que Ollama responde y tiene el modelo, antes de empezar. */
export async function checkOllama(signal?: AbortSignal): Promise<void> {
  let res: Response
  try {
    res = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(5_000)])
        : AbortSignal.timeout(5_000),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw ollamaUnreachable()
  }
  const data = (await res.json().catch(() => ({}))) as {
    models?: { name?: string; model?: string }[]
  }
  const names = (data.models ?? []).flatMap((m) => [m.name, m.model])
  const wanted = OLLAMA_MODEL.includes(":")
    ? OLLAMA_MODEL
    : `${OLLAMA_MODEL}:latest`
  if (!names.includes(OLLAMA_MODEL) && !names.includes(wanted)) {
    throw new ReplyError({
      stage: "ollama",
      kind: "config",
      message: `Ollama está abierto pero no tiene el modelo ${OLLAMA_MODEL}. Ejecuta: ollama pull ${OLLAMA_MODEL}`,
    })
  }
}

/** Pide a DeepSeek (Ollama) la conclusión en JSON. */
async function ollamaSynthesis(
  state: DebateState,
  signal: AbortSignal
): Promise<string> {
  const timeout = AbortSignal.timeout(OLLAMA_TIMEOUT_MS)
  const timedOut = () =>
    new ReplyError({
      stage: "ollama",
      kind: "timeout",
      message: `DeepSeek no respondió en ${OLLAMA_TIMEOUT_MS / 1000} s`,
    })
  let res: Response
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: buildSynthesisMessages(state),
        stream: false,
        think: false,
        format: SYNTHESIS_SCHEMA,
        options: { num_predict: 2048, num_ctx: 8192, temperature: 0.4 },
      }),
      signal: AbortSignal.any([signal, timeout]),
    })
  } catch (e) {
    if (signal.aborted) throw e
    if (timeout.aborted) throw timedOut()
    throw ollamaUnreachable()
  }
  const data = (await res.json().catch(() => {
    if (signal.aborted) throw signal.reason
    if (timeout.aborted) throw timedOut()
    return {}
  })) as { message?: { content?: string }; error?: string }
  if (!res.ok || data.error) {
    throw new ReplyError({
      stage: "ollama",
      kind: "http",
      message: `Ollama respondió ${res.status}${data.error ? `: ${data.error}` : ""}${res.status === 404 ? ` (¿has hecho «ollama pull ${OLLAMA_MODEL}»?)` : ""}`,
    })
  }
  return data.message?.content ?? ""
}

/** El servidor valida la respuesta de DeepSeek (null si no tiene el formato pedido). */
async function validateModeration(
  raw: string,
  signal: AbortSignal
): Promise<Moderation | null> {
  let res: Response
  try {
    res = await fetch("/api/moderation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
      signal,
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw new ReplyError({
      stage: "server",
      kind: "unavailable",
      message: "No se pudo conectar con el servidor de la app",
    })
  }
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean
    moderation?: Moderation
  } | null
  return res.ok && data?.ok && data.moderation ? data.moderation : null
}

/** Conclusión de Iris (DeepSeek): acuerdos, desacuerdos, cuestión abierta y expresión. */
export async function requestSynthesis(
  state: DebateState,
  signal: AbortSignal
): Promise<Moderation> {
  // Un reintento si el modelo local no respeta el formato.
  for (let attempt = 0; attempt < 2; attempt++) {
    const moderation = await validateModeration(
      await ollamaSynthesis(state, signal),
      signal
    )
    if (moderation) return moderation
  }
  throw new ReplyError({
    stage: "ollama",
    kind: "invalid",
    message:
      "DeepSeek no devolvió acuerdos, desacuerdos y cuestión abierta en el formato esperado",
  })
}

/** Cuerpo que se envía al servidor: del historial solo viaja el texto de cada turno. */
const toBody = (state: DebateState) =>
  JSON.stringify({
    question: state.question,
    profiles: state.profiles,
    turns: state.turns.map((t) => ({ text: t.text })),
  })

async function postToServer(
  provider: DebaterId,
  state: DebateState,
  signal: AbortSignal
) {
  let res: Response
  try {
    res = await fetch(`/api/${provider}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: toBody(state),
      signal,
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw new ReplyError({
      stage: "server",
      kind: "unavailable",
      message: "No se pudo conectar con el servidor de la app",
    })
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      error?: DebateError
    } | null
    throw new ReplyError(
      data?.error ?? {
        stage: provider,
        kind: "http",
        message: `Error ${res.status}`,
      }
    )
  }
  return res
}

/**
 * Eventos del turno siguiente (turns.length) del participante: trozos de texto
 * mientras se escribe y, al final, el turno con su expresión ya validada.
 */
export async function* streamReply(
  provider: DebaterId,
  state: DebateState,
  signal: AbortSignal
): AsyncGenerator<TurnEvent> {
  const res = await postToServer(provider, state, signal)
  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const parse = (line: string): TurnEvent | null => {
    if (!line.trim()) return null
    try {
      return JSON.parse(line) as TurnEvent
    } catch {
      return null
    }
  }
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const line of lines) {
      const event = parse(line)
      if (event) yield event
    }
  }
  const last = parse(buffer)
  if (last) yield last
}
