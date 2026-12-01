import { lineStreamToText, resolveMessages } from "@/lib/resolve-messages"

// DeepSeek R1 razona antes de responder aunque se pida think:false, y ese razonamiento
// también cuenta para num_predict: necesita margen. La longitud visible la limita MAX_REPLY_CHARS.
const OLLAMA_MAX_TOKENS = 2048

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434"
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "deepseek-r1:8b"

export async function POST(request: Request) {
  const messages = await resolveMessages(request)
  if (messages instanceof Response) return messages

  let upstream: Response
  try {
    upstream = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages,
        stream: true,
        think: false,
        options: {
          num_predict: OLLAMA_MAX_TOKENS,
          // El prompt de la persona + el historial del debate superan los 4096 tokens por defecto.
          num_ctx: 8192,
          // Valores recomendados por DeepSeek para R1: evitan respuestas incoherentes.
          temperature: 0.6,
          top_p: 0.95,
        },
      }),
      signal: request.signal,
    })
  } catch {
    return Response.json(
      { error: `No se pudo conectar con Ollama en ${OLLAMA_URL}` },
      { status: 502 }
    )
  }

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => "")
    return Response.json({ error: `Ollama respondió ${upstream.status}`, detail }, { status: 502 })
  }

  // Ollama devuelve NDJSON: una línea JSON por fragmento.
  return lineStreamToText(upstream.body, (line) => {
    const data = JSON.parse(line) as { message?: { content?: string }; error?: string }
    if (data.error) throw new Error(data.error)
    return data.message?.content
  })
}
