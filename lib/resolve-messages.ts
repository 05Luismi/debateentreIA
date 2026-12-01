import type { ChatMessage } from "@/lib/chat-types"
import { buildDebateMessages, speakerAt, validateDebate, type DebateRequest } from "@/lib/debate"
import { getPersonaPrompt, withPersona } from "@/lib/persona"
import { MAX_REPLY_CHARS } from "@/lib/limits"
import { DEFAULT_PERSONA, isPersonaId } from "@/lib/personas"

export { MAX_REPLY_TOKENS } from "@/lib/limits"

/**
 * Body admitido por /api/ollama y /api/openai:
 * - Chat:    { messages: ChatMessage[], persona?: PersonaId }
 * - Debate:  { debate: { topic: string, turns: DebateTurn[] } }
 *            (habla la persona a la que le toca según el número de turnos)
 *
 * Devuelve los mensajes listos para el modelo (con la persona como "system") o una Response de error.
 */
export async function resolveMessages(request: Request): Promise<ChatMessage[] | Response> {
  const body = (await request.json().catch(() => ({}))) as {
    messages?: ChatMessage[]
    persona?: string
    debate?: DebateRequest
  }

  if (body.debate !== undefined) {
    const error = validateDebate(body.debate)
    if (error) return Response.json({ error }, { status: 400 })
    const speaker = speakerAt(body.debate.turns.length)
    return buildDebateMessages(getPersonaPrompt(speaker), body.debate)
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return Response.json({ error: "messages es requerido" }, { status: 400 })
  }
  const personaId = isPersonaId(body.persona) ? body.persona : DEFAULT_PERSONA
  return withPersona(body.messages, personaId)
}

/** Convierte un stream de bytes línea a línea, emitiendo solo el texto que devuelve `parse`. */
export function lineStreamToText(
  body: ReadableStream<Uint8Array>,
  parse: (line: string) => string | undefined
): Response {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ""
  let emitted = 0
  let finished = false

  const emit = (line: string, controller: TransformStreamDefaultController<Uint8Array>) => {
    if (finished || !line.trim()) return
    const text = parse(line)
    if (!text) return
    const room = MAX_REPLY_CHARS - emitted
    controller.enqueue(encoder.encode(text.slice(0, room)))
    emitted += text.length
    if (emitted >= MAX_REPLY_CHARS) {
      finished = true
      controller.terminate() // cierra la respuesta y cancela la generación aguas arriba
    }
  }

  const toText = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) emit(line, controller)
      if (finished) buffer = ""
    },
    flush(controller) {
      emit(buffer, controller)
    },
  })

  return new Response(body.pipeThrough(toText), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })
}
