import type { ChatMessage } from "@/lib/chat-types"
import { lineStreamToText } from "@/lib/resolve-messages"

/**
 * Llama a una API con formato "chat/completions" de OpenAI (OpenAI, Mistral…)
 * y devuelve la respuesta como stream de texto plano.
 */
export async function streamChatCompletions(opts: {
  provider: string
  url: string
  apiKey: string | undefined
  model: string
  messages: ChatMessage[]
  signal: AbortSignal
  extraBody?: Record<string, unknown>
}): Promise<Response> {
  const { provider, url, apiKey, model, messages, signal, extraBody } = opts
  if (!apiKey) {
    return Response.json({ error: `Falta la API key de ${provider} en .env.local` }, { status: 500 })
  }

  let upstream: Response
  try {
    upstream = await fetch(`${url}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, stream: true, ...extraBody }),
      signal,
    })
  } catch {
    return Response.json({ error: `No se pudo conectar con ${provider}` }, { status: 502 })
  }

  if (!upstream.ok || !upstream.body) {
    const data = (await upstream.json().catch(() => ({}))) as {
      error?: { message?: string }
      message?: string
    }
    return Response.json(
      { error: `${provider} respondió ${upstream.status}`, detail: data.error?.message ?? data.message },
      { status: 502 }
    )
  }

  // Server-Sent Events: líneas "data: {...}" y al final "data: [DONE]".
  return lineStreamToText(upstream.body, (line) => {
    if (!line.startsWith("data:")) return
    const payload = line.slice(5).trim()
    if (payload === "[DONE]") return
    const data = JSON.parse(payload) as {
      choices?: { delta?: { content?: string } }[]
      error?: { message?: string }
    }
    if (data.error) throw new Error(data.error.message ?? `Error de ${provider}`)
    const content = data.choices?.[0]?.delta?.content
    return typeof content === "string" ? content : undefined
  })
}
