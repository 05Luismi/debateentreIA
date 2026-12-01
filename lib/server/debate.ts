// SOLO SERVIDOR: ejecuta el debate completo de una vez (endpoint /api/debate, respuesta JSON).
//
// Cada ronda: DeepSeek (Ollama) → OpenAI → Iris (Mistral, mediadora).
// En la ronda 5 Iris cierra con el balance final: acuerdos, desacuerdos y cuestión abierta.
import {
  REPLY_MAX_TOKENS,
  buildSynthesisMessages,
  buildTurnMessages,
  makeTurn,
  parseSynthesis,
  speakerNames,
  tidyReply,
  type DebateConfig,
} from "@/lib/debate"
import {
  DEBATERS,
  DEBATE_TOTAL_TURNS,
  MEDIATOR,
  MEDIATOR_NAME,
  PROVIDER_LABEL,
  roundAt,
  speakerAt,
  type DebateState,
  type DebateTurn,
  type Moderation,
} from "@/lib/profiles"
import { CONFIG, ProviderError, chatCompletion, checkOllama, ollamaText } from "@/lib/server/providers"

export class DebateRunError extends Error {
  constructor(
    readonly failure: ProviderError,
    readonly turns: DebateTurn[]
  ) {
    super(failure.message)
  }
}

/** Balance final de Iris (Mistral) en formato JSON. Un reintento si el formato no es válido. */
export async function synthesize(state: DebateState, requestId: string, signal?: AbortSignal): Promise<Moderation> {
  const messages = buildSynthesisMessages(state)
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { text } = await chatCompletion(MEDIATOR, messages, {
      requestId,
      detail: `balance final de ${MEDIATOR_NAME} (intento ${attempt})`,
      signal,
      maxTokens: 600,
      json: true,
    })
    const parsed = parseSynthesis(text)
    if (parsed) {
      return { provider: "mistral", speaker: `${MEDIATOR_NAME} · ${PROVIDER_LABEL.mistral}`, ...parsed }
    }
  }
  throw new ProviderError("mistral", "invalid", "La síntesis de Mistral no tiene acuerdos, desacuerdos y cuestión abierta")
}

export async function runDebate(cfg: DebateConfig, requestId: string, signal?: AbortSignal) {
  const names = speakerNames(cfg.profiles)
  const state: DebateState = { ...cfg, turns: [] }

  try {
    // Si Ollama no está, se avisa antes de gastar llamadas a las APIs de pago.
    await checkOllama(requestId, signal)

    // Todos los turnos menos el último (que es el balance final).
    for (let index = 0; index < DEBATE_TOTAL_TURNS - 1; index++) {
      const provider = speakerAt(index)
      const messages = buildTurnMessages(state)
      const detail = `ronda ${roundAt(index)} · ${provider === MEDIATOR ? "mediación" : `perfil ${cfg.profiles[provider as (typeof DEBATERS)[number]]}`}`

      const raw =
        provider === "ollama"
          ? await ollamaText(messages, { requestId, detail, signal })
          : (await chatCompletion(provider, messages, { requestId, detail, signal, maxTokens: REPLY_MAX_TOKENS })).text

      state.turns.push(makeTurn(index, cfg.profiles, names, tidyReply(raw, names[provider])))
    }

    const moderation = await synthesize(state, requestId, signal)
    return {
      participants: [
        ...DEBATERS.map((provider) => ({
          provider,
          role: "debater" as const,
          profile: cfg.profiles[provider],
          speaker: names[provider],
          model: CONFIG[provider].model,
        })),
        { provider: MEDIATOR, role: "mediator" as const, profile: null, speaker: MEDIATOR_NAME, model: CONFIG.mistral.model },
      ],
      turns: state.turns,
      moderation,
    }
  } catch (e) {
    if (e instanceof ProviderError) throw new DebateRunError(e, state.turns)
    throw e
  }
}
