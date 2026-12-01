import { streamChatCompletions } from "@/lib/openai-compatible"
import { MAX_REPLY_TOKENS, resolveMessages } from "@/lib/resolve-messages"

const OPENAI_URL = process.env.OPENAI_URL ?? "https://api.openai.com/v1"
const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-5.4-mini"

export async function POST(request: Request) {
  const messages = await resolveMessages(request)
  if (messages instanceof Response) return messages

  return streamChatCompletions({
    provider: "OpenAI",
    url: OPENAI_URL,
    apiKey: process.env.OPENAI_API_KEY ?? process.env.openai_api_key,
    model: OPENAI_MODEL,
    messages,
    signal: request.signal,
    extraBody: {
      // Sin razonamiento: así todo el tope de tokens va a la respuesta visible.
      reasoning_effort: "none",
      max_completion_tokens: MAX_REPLY_TOKENS,
    },
  })
}
