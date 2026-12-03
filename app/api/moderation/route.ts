import { parseSynthesis } from "@/lib/debate"
import { MEDIATOR, MEDIATOR_NAME, PROVIDER_LABEL } from "@/lib/profiles"
import type { Moderation } from "@/lib/profiles"
import { log } from "@/lib/server/providers"

/**
 * POST /api/moderation — valida en el servidor la conclusión de DeepSeek.
 *
 * La interfaz llama a Ollama desde el navegador (ver lib/stream-reply.ts) y envía
 * aquí su respuesta tal cual: { "raw": "<JSON de DeepSeek>" }. El servidor comprueba
 * acuerdos, desacuerdos y cuestión abierta, valida que `expresion` pertenezca al
 * catálogo (si falta o es desconocida, conserva la conclusión y usa "idle") e
 * identifica el modelo (modelo: "deepseek").
 */
export async function POST(request: Request) {
  const id = crypto.randomUUID().slice(0, 8)
  const body = (await request.json().catch(() => null)) as {
    raw?: unknown
  } | null
  if (!body || typeof body.raw !== "string" || !body.raw.trim()) {
    log(id, "✗ /api/moderation · petición rechazada (400) · falta raw")
    return Response.json(
      {
        ok: false,
        error: {
          stage: "validation",
          kind: "invalid_input",
          message: "Falta raw: la respuesta de DeepSeek",
        },
      },
      { status: 400 }
    )
  }

  const parsed = parseSynthesis(body.raw)
  if (!parsed) {
    log(
      id,
      "✗ /api/moderation · la conclusión de DeepSeek no tiene el formato pedido (422)"
    )
    return Response.json(
      {
        ok: false,
        error: {
          stage: "ollama",
          kind: "invalid",
          message:
            "DeepSeek no devolvió acuerdos, desacuerdos y cuestión abierta en el formato esperado",
        },
      },
      { status: 422 }
    )
  }

  const { expresionValida, ...rest } = parsed
  log(
    id,
    `/api/moderation · conclusión de deepseek · expresion ${rest.expresion}${expresionValida ? "" : " (falta o no está en el catálogo → idle)"}`
  )
  const moderation: Moderation = {
    provider: MEDIATOR,
    modelo: "deepseek",
    speaker: `${MEDIATOR_NAME} · ${PROVIDER_LABEL[MEDIATOR]}`,
    ...rest,
  }
  return Response.json({ ok: true, moderation, expresionValida })
}
