// SE EJECUTA EN EL NAVEGADOR.
//
// - DeepSeek (Ollama): el navegador llama DIRECTAMENTE a Ollama. En Vercel la ruta /api se
//   ejecuta en los servidores de Vercel, donde "localhost" no es tu ordenador; el navegador sí
//   está en tu ordenador, así que puede llegar a http://localhost:11434.
// - OpenAI y Mistral: siguen pasando por /api/openai y /api/mistral, porque sus API keys
//   no pueden llegar al navegador.
import { buildTurnMessages } from "@/lib/debate"
import type { DebateError, DebateState, Moderation, Provider } from "@/lib/profiles"

export const OLLAMA_URL = (process.env.NEXT_PUBLIC_OLLAMA_URL || "http://localhost:11434").replace(/\/+$/, "")
export const OLLAMA_MODEL = process.env.NEXT_PUBLIC_OLLAMA_MODEL || "deepseek-r1:8b"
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
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw ollamaUnreachable()
  }
  const data = (await res.json().catch(() => ({}))) as { models?: { name?: string; model?: string }[] }
  const names = (data.models ?? []).flatMap((m) => [m.name, m.model])
  const wanted = OLLAMA_MODEL.includes(":") ? OLLAMA_MODEL : `${OLLAMA_MODEL}:latest`
  if (!names.includes(OLLAMA_MODEL) && !names.includes(wanted)) {
    throw new ReplyError({
      stage: "ollama",
      kind: "config",
      message: `Ollama está abierto pero no tiene el modelo ${OLLAMA_MODEL}. Ejecuta: ollama pull ${OLLAMA_MODEL}`,
    })
  }
}

/** Lee un stream línea a línea. */
async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split("\n")
    buffer = parts.pop() ?? ""
    for (const p of parts) if (p.trim()) yield p
  }
  if (buffer.trim()) yield buffer
}

async function* streamOllama(state: DebateState, signal: AbortSignal): AsyncGenerator<string> {
  const timeout = AbortSignal.timeout(OLLAMA_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        // Incluye el system prompt de la persona y las reglas del turno.
        messages: buildTurnMessages(state),
        stream: true,
        think: false,
        options: { num_predict: 1024, num_ctx: 8192, temperature: 0.6, top_p: 0.95 },
      }),
      signal: AbortSignal.any([signal, timeout]),
    })
  } catch (e) {
    if (signal.aborted) throw e
    if (timeout.aborted) {
      throw new ReplyError({ stage: "ollama", kind: "timeout", message: `Ollama no respondió en ${OLLAMA_TIMEOUT_MS / 1000} s` })
    }
    throw ollamaUnreachable()
  }
  if (!res.ok || !res.body) {
    const detail = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? ""
    throw new ReplyError({
      stage: "ollama",
      kind: "http",
      message: `Ollama respondió ${res.status}${detail ? `: ${detail}` : ""}${res.status === 404 ? ` (¿has hecho «ollama pull ${OLLAMA_MODEL}»?)` : ""}`,
    })
  }

  // Ollama responde NDJSON: un objeto JSON por línea.
  try {
    for await (const line of lines(res.body)) {
      const data = JSON.parse(line) as { message?: { content?: string }; error?: string }
      if (data.error) throw new ReplyError({ stage: "ollama", kind: "http", message: `Ollama: ${data.error}` })
      if (data.message?.content) yield data.message.content
    }
  } catch (e) {
    if (e instanceof ReplyError || signal.aborted) throw e
    if (timeout.aborted) {
      throw new ReplyError({ stage: "ollama", kind: "timeout", message: `Ollama no respondió en ${OLLAMA_TIMEOUT_MS / 1000} s` })
    }
    throw new ReplyError({ stage: "ollama", kind: "invalid", message: "Se cortó la respuesta de Ollama" })
  }
}

/** Cuerpo que se envía al servidor: del historial solo viaja el texto de cada turno. */
const toBody = (state: DebateState) =>
  JSON.stringify({ question: state.question, profiles: state.profiles, turns: state.turns.map((t) => ({ text: t.text })) })

async function postToServer(provider: "openai" | "mistral", state: DebateState, signal: AbortSignal) {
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
    throw new ReplyError({ stage: "server", kind: "unavailable", message: "No se pudo conectar con el servidor de la app" })
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: DebateError } | null
    throw new ReplyError(data?.error ?? { stage: provider, kind: "http", message: `Error ${res.status}` })
  }
  return res
}

/**
 * Devuelve en streaming el texto del turno siguiente (turns.length) de `provider`.
 */
export async function* streamReply(provider: Provider, state: DebateState, signal: AbortSignal): AsyncGenerator<string> {
  if (provider === "ollama") {
    yield* streamOllama(state, signal)
    return
  }
  const res = await postToServer(provider, state, signal)
  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    yield decoder.decode(value, { stream: true })
  }
}

/** Balance final de Iris (Mistral): acuerdos, desacuerdos y cuestión abierta. */
export async function requestSynthesis(state: DebateState, signal: AbortSignal): Promise<Moderation> {
  const res = await postToServer("mistral", state, signal)
  const data = (await res.json()) as { ok: boolean; moderation?: Moderation }
  if (!data.moderation) {
    throw new ReplyError({ stage: "mistral", kind: "invalid", message: "Mistral no devolvió el balance final" })
  }
  return data.moderation
}
