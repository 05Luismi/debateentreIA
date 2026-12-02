// SOLO SERVIDOR: lógica común de /api/openai y /api/mistral.
// El navegador coordina el debate (porque DeepSeek se llama desde el navegador)
// y pide aquí, turno a turno, las intervenciones que necesitan una API key.
import {
  REPLY_MAX_TOKENS,
  buildTurnMessages,
  validateState,
} from "@/lib/debate"
import {
  DEBATE_TOTAL_TURNS,
  PROVIDER_LABEL,
  roundAt,
  speakerAt,
  type DebateFailure,
} from "@/lib/profiles"
import { ProviderError, log, streamCompletion } from "@/lib/server/providers"

/**
 * Body: { question, profiles: { openai: <perfil>, mistral: <perfil> }, turns: [{ text }, …] }
 * Respuesta: texto plano en streaming con la intervención del participante.
 * Errores: JSON { ok: false, error: { stage, kind, message } }.
 * (La conclusión la hace DeepSeek, desde el navegador o desde /api/debate.)
 */
export async function handleTurn(
  request: Request,
  provider: "openai" | "mistral"
): Promise<Response> {
  const id = crypto.randomUUID().slice(0, 8)
  const fail = (status: number, error: DebateFailure["error"]) =>
    Response.json({ ok: false, id, error } satisfies DebateFailure, { status })

  const body = await request.json().catch(() => undefined)
  const state = validateState(body)
  if ("error" in state) {
    log(
      id,
      `✗ /api/${provider} · petición rechazada (400) sin llamar a ningún modelo · ${state.error}`
    )
    return fail(400, {
      stage: "validation",
      kind: "invalid_input",
      message: state.error,
    })
  }

  const index = state.turns.length
  const expected = speakerAt(index)
  if (expected !== provider) {
    const message = `El turno ${index + 1} le corresponde a ${PROVIDER_LABEL[expected]}, no a ${PROVIDER_LABEL[provider]}`
    log(id, `✗ /api/${provider} · petición rechazada (400) · ${message}`)
    return fail(400, { stage: "validation", kind: "invalid_input", message })
  }

  // El identificador de perfil que envía el cliente decide las instrucciones del participante.
  const what = `perfil ${state.profiles[provider]}`
  log(
    id,
    `/api/${provider} · turno ${index + 1}/${DEBATE_TOTAL_TURNS} · ronda ${roundAt(index)} · ${what}`
  )

  try {
    const stream = await streamCompletion(provider, buildTurnMessages(state), {
      requestId: id,
      detail: `ronda ${roundAt(index)} · ${what}`,
      signal: request.signal,
      maxTokens: REPLY_MAX_TOKENS,
    })
    return new Response(stream, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    })
  } catch (e) {
    if (e instanceof ProviderError) {
      return fail(e.httpStatus, {
        stage: e.stage,
        kind: e.kind,
        message: e.message,
      })
    }
    if (request.signal.aborted) return new Response(null, { status: 499 })
    console.error(`[debate ${id}] error inesperado`, e)
    return fail(500, {
      stage: "server",
      kind: "internal",
      message: "Error interno del servidor",
    })
  }
}
