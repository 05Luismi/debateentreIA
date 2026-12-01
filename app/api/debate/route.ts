import type { DebateFailure, DebateSuccess } from "@/lib/profiles"
import { DebateError, runDebate, validateConfig } from "@/lib/server/debate"
import { log } from "@/lib/server/providers"

// Un debate completo encadena varias llamadas a modelos: puede tardar minutos.
export const maxDuration = 300

/**
 * POST /api/debate
 * Body: { "question": string, "profiles": { "openai": PerfilId, "mistral": PerfilId }, "rounds"?: 1-3 }
 */
export async function POST(request: Request) {
  const id = crypto.randomUUID().slice(0, 8)
  const started = Date.now()

  const body = await request.json().catch(() => undefined)
  const cfg = validateConfig(body)
  if ("error" in cfg) {
    // Rechazo antes de contactar con ningún modelo.
    log(id, `✗ petición rechazada (400) sin llamar a ningún modelo · ${cfg.error}`)
    return Response.json(
      { ok: false, id, error: { stage: "validation", kind: "invalid_input", message: cfg.error } } satisfies DebateFailure,
      { status: 400 }
    )
  }

  log(
    id,
    `nueva petición · openai=${cfg.profiles.openai} · mistral=${cfg.profiles.mistral} · rondas=${cfg.rounds} · pregunta="${cfg.question.slice(0, 80)}"`
  )

  try {
    const result = await runDebate(cfg, id, request.signal)
    const durationMs = Date.now() - started
    log(id, `✓ debate completado en ${durationMs} ms (${result.turns.length} turnos + síntesis)`)
    return Response.json({
      ok: true,
      id,
      question: cfg.question,
      rounds: cfg.rounds,
      ...result,
      durationMs,
    } satisfies DebateSuccess)
  } catch (e) {
    if (e instanceof DebateError) {
      const { stage, kind, message, httpStatus } = e.failure
      log(id, `✗ debate abortado · falla ${stage} (${kind}) → HTTP ${httpStatus}`)
      return Response.json(
        { ok: false, id, error: { stage, kind, message }, turns: e.turns } satisfies DebateFailure,
        { status: httpStatus }
      )
    }
    if (request.signal.aborted) {
      log(id, "petición cancelada por el cliente")
      return new Response(null, { status: 499 })
    }
    // Error no previsto: no se exponen detalles internos al cliente.
    console.error(`[debate ${id}] error inesperado`, e)
    return Response.json(
      { ok: false, id, error: { stage: "server", kind: "internal", message: "Error interno del servidor" } },
      { status: 500 }
    )
  }
}
