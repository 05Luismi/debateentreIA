// SOLO SERVIDOR: clientes HTTP de OpenAI, Mistral y Ollama.
// Las claves se leen de process.env (sin prefijo NEXT_PUBLIC_), así nunca llegan al navegador.
import type { ChatMessage } from "@/lib/chat-types"

export type ProviderStage = "openai" | "mistral" | "ollama"

export type ProviderErrorKind =
  | "config" // falta la clave o la configuración
  | "timeout" // se agotó el tiempo de espera
  | "unavailable" // no se pudo conectar (p. ej. Ollama apagado)
  | "http" // el proveedor respondió con un código de error
  | "invalid" // respuesta vacía o con formato inesperado

export class ProviderError extends Error {
  constructor(
    readonly stage: ProviderStage,
    readonly kind: ProviderErrorKind,
    message: string,
    readonly upstreamStatus?: number
  ) {
    super(message)
    this.name = "ProviderError"
  }

  /** Código HTTP que devuelve nuestro servicio para este fallo. */
  get httpStatus(): number {
    if (this.kind === "timeout") return 504
    if (this.kind === "unavailable" || this.kind === "config") return 503
    return 502
  }
}

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export const CONFIG = {
  openai: {
    url: process.env.OPENAI_URL ?? "https://api.openai.com/v1",
    model: process.env.OPENAI_MODEL ?? "gpt-5.4-mini",
    apiKey: () => process.env.OPENAI_API_KEY,
    timeoutMs: num(process.env.OPENAI_TIMEOUT_MS, 45_000),
  },
  mistral: {
    url: process.env.MISTRAL_URL ?? "https://api.mistral.ai/v1",
    model: process.env.MISTRAL_MODEL ?? "mistral-medium-latest",
    apiKey: () => process.env.MISTRAL_API_KEY,
    timeoutMs: num(process.env.MISTRAL_TIMEOUT_MS, 45_000),
  },
  ollama: {
    url: process.env.OLLAMA_URL ?? "http://localhost:11434",
    model: process.env.OLLAMA_MODEL ?? "deepseek-r1:8b",
    // Un modelo local tarda bastante más, sobre todo en la primera carga.
    timeoutMs: num(process.env.OLLAMA_TIMEOUT_MS, 180_000),
  },
} as const

const LABEL: Record<ProviderStage, string> = {
  openai: "OpenAI",
  mistral: "Mistral",
  ollama: "Ollama/DeepSeek",
}

/** Registro del servidor: identifica cada llamada sin mostrar nunca cabeceras ni claves. */
export function log(requestId: string, message: string) {
  console.info(`[debate ${requestId}] ${message}`)
}

/**
 * fetch con tiempo de espera. Traduce los fallos de red a ProviderError
 * indicando qué proveedor ha fallado.
 */
async function fetchJson(
  stage: ProviderStage,
  url: string,
  init: RequestInit & { timeoutMs: number; signal?: AbortSignal }
): Promise<unknown> {
  const timeout = AbortSignal.timeout(init.timeoutMs)
  const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout

  let res: Response
  try {
    res = await fetch(url, { ...init, signal })
  } catch (e) {
    if (timeout.aborted) {
      throw new ProviderError(
        stage,
        "timeout",
        `${LABEL[stage]} no respondió en ${init.timeoutMs / 1000} s`
      )
    }
    if (init.signal?.aborted) throw e // el cliente canceló la petición
    throw new ProviderError(stage, "unavailable", `No se pudo conectar con ${LABEL[stage]} (${url.split("/").slice(0, 3).join("/")})`)
  }

  let data: unknown
  try {
    data = await res.json()
  } catch {
    if (timeout.aborted) {
      throw new ProviderError(stage, "timeout", `${LABEL[stage]} no respondió en ${init.timeoutMs / 1000} s`)
    }
    data = undefined
  }

  if (!res.ok) {
    const d = data as { error?: { message?: string } | string; message?: string } | undefined
    const detail = typeof d?.error === "string" ? d.error : (d?.error?.message ?? d?.message ?? "")
    throw new ProviderError(
      stage,
      "http",
      `${LABEL[stage]} respondió ${res.status}${detail ? `: ${detail}` : ""}`,
      res.status
    )
  }
  if (data === undefined) {
    throw new ProviderError(stage, "invalid", `${LABEL[stage]} devolvió una respuesta que no es JSON`)
  }
  return data
}

/** Llamada a una API con formato chat/completions (OpenAI y Mistral). */
export async function chatCompletion(
  stage: "openai" | "mistral",
  messages: ChatMessage[],
  opts: { requestId: string; detail: string; signal?: AbortSignal; maxTokens: number }
): Promise<{ text: string; truncated: boolean }> {
  const cfg = CONFIG[stage]
  const apiKey = cfg.apiKey()
  if (!apiKey) {
    throw new ProviderError(stage, "config", `Falta la variable de entorno ${stage.toUpperCase()}_API_KEY en el servidor`)
  }

  const extra =
    stage === "openai"
      ? // Sin razonamiento: todo el tope de tokens va a la respuesta visible.
        { reasoning_effort: "none", max_completion_tokens: opts.maxTokens }
      : { max_tokens: opts.maxTokens }

  log(opts.requestId, `→ ${LABEL[stage]} · modelo ${cfg.model} · ${opts.detail}`)
  const started = Date.now()
  try {
    const data = (await fetchJson(stage, `${cfg.url}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: cfg.model, messages, ...extra }),
      timeoutMs: cfg.timeoutMs,
      signal: opts.signal,
    })) as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] }

    const choice = data.choices?.[0]
    const text = typeof choice?.message?.content === "string" ? choice.message.content.trim() : ""
    if (!text) throw new ProviderError(stage, "invalid", `${LABEL[stage]} devolvió una respuesta vacía`)

    log(opts.requestId, `← ${LABEL[stage]} OK · ${Date.now() - started} ms · ${text.length} caracteres`)
    return { text, truncated: choice?.finish_reason === "length" }
  } catch (e) {
    if (e instanceof ProviderError) {
      log(opts.requestId, `✗ ${LABEL[stage]} · ${e.kind} · ${Date.now() - started} ms · ${e.message}`)
    }
    throw e
  }
}

/** Comprueba rápido que Ollama está levantado y que tiene el modelo descargado. */
export async function checkOllama(requestId: string, signal?: AbortSignal): Promise<void> {
  const cfg = CONFIG.ollama
  log(requestId, `→ Ollama · comprobando disponibilidad en ${cfg.url}`)
  try {
    const data = (await fetchJson("ollama", `${cfg.url}/api/tags`, {
      method: "GET",
      timeoutMs: 5_000,
      signal,
    })) as { models?: { name?: string; model?: string }[] }
    const names = (data.models ?? []).flatMap((m) => [m.name, m.model])
    const wanted = cfg.model.includes(":") ? cfg.model : `${cfg.model}:latest`
    if (!names.includes(cfg.model) && !names.includes(wanted)) {
      throw new ProviderError(
        "ollama",
        "config",
        `Ollama está activo pero no tiene el modelo ${cfg.model} (ejecuta: ollama pull ${cfg.model})`
      )
    }
    log(requestId, `← Ollama disponible · modelo ${cfg.model} presente`)
  } catch (e) {
    if (e instanceof ProviderError) log(requestId, `✗ Ollama · ${e.kind} · ${e.message}`)
    throw e
  }
}

/** Llamada a Ollama (/api/chat). Con `format` pide salida JSON estructurada. */
async function ollamaChat(
  messages: ChatMessage[],
  opts: { requestId: string; detail: string; signal?: AbortSignal; format?: object; numPredict: number }
): Promise<string> {
  const cfg = CONFIG.ollama
  log(opts.requestId, `→ Ollama/DeepSeek · modelo ${cfg.model} · ${opts.detail}`)
  const started = Date.now()
  try {
    const data = (await fetchJson("ollama", `${cfg.url}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        stream: false,
        think: false,
        ...(opts.format ? { format: opts.format } : {}),
        // DeepSeek R1 puede razonar aunque se pida think:false: num_predict deja margen para ello.
        options: { num_ctx: 8192, num_predict: opts.numPredict, temperature: 0.5, top_p: 0.95 },
      }),
      timeoutMs: cfg.timeoutMs,
      signal: opts.signal,
    })) as { message?: { content?: string }; error?: string }

    if (data.error) throw new ProviderError("ollama", "http", `Ollama: ${data.error}`)
    // Quita el razonamiento <think>…</think> si el modelo lo incluye en la respuesta.
    const text = (data.message?.content ?? "")
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .replace(/^[\s\S]*<\/think>/, "")
      .trim()
    if (!text) throw new ProviderError("ollama", "invalid", "DeepSeek devolvió una respuesta vacía")
    log(opts.requestId, `← Ollama/DeepSeek OK · ${Date.now() - started} ms · ${text.length} caracteres`)
    return text
  } catch (e) {
    if (e instanceof ProviderError) {
      log(opts.requestId, `✗ Ollama/DeepSeek · ${e.kind} · ${Date.now() - started} ms · ${e.message}`)
    }
    throw e
  }
}

/** Intervención de texto de la mediadora. */
export function ollamaText(
  messages: ChatMessage[],
  opts: { requestId: string; detail: string; signal?: AbortSignal }
): Promise<string> {
  return ollamaChat(messages, { ...opts, numPredict: 1024 })
}

/** Respuesta JSON que cumple el esquema indicado (síntesis final). */
export async function ollamaJson(
  messages: ChatMessage[],
  schema: object,
  opts: { requestId: string; detail: string; signal?: AbortSignal }
): Promise<unknown> {
  const raw = await ollamaChat(messages, { ...opts, format: schema, numPredict: 2048 })
  try {
    return JSON.parse(raw)
  } catch {
    throw new ProviderError("ollama", "invalid", "DeepSeek no devolvió un JSON válido")
  }
}
