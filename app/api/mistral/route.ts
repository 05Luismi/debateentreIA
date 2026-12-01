import { streamChatCompletions } from "@/lib/openai-compatible"
import { MAX_REPLY_TOKENS, resolveMessages } from "@/lib/resolve-messages"

const MISTRAL_URL = process.env.MISTRAL_URL ?? "https://api.mistral.ai/v1"
const MISTRAL_MODEL = process.env.MISTRAL_MODEL ?? "mistral-medium-latest"

export async function POST(request: Request) {
  const messages = await resolveMessages(request)
  if (messages instanceof Response) return messages

  return streamChatCompletions({
    provider: "Mistral",
    url: MISTRAL_URL,
    apiKey: process.env.MISTRAL_API_KEY,
    model: MISTRAL_MODEL,
    messages,
    signal: request.signal,
    extraBody: { max_tokens: MAX_REPLY_TOKENS },
  })
}
