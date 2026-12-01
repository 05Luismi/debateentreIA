/** Tope de tokens por respuesta para APIs sin razonamiento (OpenAI, Mistral). */
export const MAX_REPLY_TOKENS = 320

/**
 * Tope duro de texto visible por respuesta (~15 líneas en el chat).
 * Al superarlo se corta el stream (y la generación). El cliente recorta a la última frase completa.
 */
export const MAX_REPLY_CHARS = 1100
