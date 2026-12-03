// Catálogo de las expresiones que pueden devolver los modelos: las 28 de
// BoopFace más 9 emociones fuertes (furia, gritar, llanto…) que se construyen
// sobre una expresión BoopFace (`base`) y añaden boca, cejas, color, efectos y
// un tono de voz que se ve mientras el avatar "dice" su intervención.
// Lo usan los prompts (para explicar cuándo usar cada una), el servidor (para
// validar el campo `expresion`) y la interfaz (para reproducirla con avatar.play()).
import type { BoopFaceAction } from "boopface"

/** Tono con el que el avatar dice su intervención (se ve en la cara, el cuerpo y la tarjeta). */
export type Tone =
  "calm" | "angry" | "furious" | "sad" | "crying" | "happy" | "nervous"

export const EXPRESSIONS = [
  {
    id: "idle",
    name: "Reposo",
    when: "intervención neutra, sin carga emocional",
  },
  {
    id: "bored",
    name: "Aburrido",
    when: "el otro repite argumentos ya dichos",
  },
  {
    id: "waiting-spin",
    name: "Espera · giro",
    when: "das vueltas a una idea que aún no tienes resuelta",
  },
  {
    id: "waiting-wrap",
    name: "Espera · vuelta",
    when: "retomas un punto anterior y le das la vuelta",
  },
  {
    id: "waiting-wave",
    name: "Espera · ola",
    when: "planteas varias opciones sin decidirte todavía",
  },
  {
    id: "input",
    name: "Escribiendo",
    when: "tomas nota de un dato o de un punto en común",
  },
  {
    id: "affirm",
    name: "Asentir",
    when: "aceptas una evidencia o un argumento convincente del otro",
  },
  { id: "success", name: "Éxito", when: "crees haber demostrado tu postura" },
  {
    id: "failure",
    name: "Fallo",
    when: "reconoces un error o un punto débil propio",
  },
  {
    id: "wary",
    name: "Recelo",
    when: "pones en duda una afirmación o pides pruebas",
  },
  {
    id: "inspect",
    name: "Examinar",
    when: "analizas un dato o un ejemplo concreto en detalle",
  },
  {
    id: "observe",
    name: "Observar",
    when: "señalas algo que se ha pasado por alto",
  },
  {
    id: "think",
    name: "Pensar",
    when: "reflexionas en voz alta antes de responder",
  },
  {
    id: "ponder",
    name: "Cavilar",
    when: "sopesas pros y contras de varias opciones",
  },
  {
    id: "bow",
    name: "Reverencia",
    when: "saludas, agradeces o cedes con cortesía",
  },
  {
    id: "angry",
    name: "Enfado",
    when: "rechazas con firmeza algo que consideras grave o injusto",
  },
  {
    id: "refuse",
    name: "Negar",
    when: "te niegas a aceptar una propuesta concreta",
  },
  {
    id: "shake",
    name: "Apartar la vista",
    when: "discrepas de lo que acaba de decir el otro",
  },
  {
    id: "surprise",
    name: "Sorpresa",
    when: "algo que ha dicho el otro te sorprende",
  },
  {
    id: "love",
    name: "Amor",
    when: "una idea te entusiasma o coincides plenamente",
  },
  { id: "wink", name: "Guiño", when: "usas ironía amable o complicidad" },
  { id: "smug", name: "Presumido", when: "estás muy seguro de tener razón" },
  { id: "bounce", name: "Rebote", when: "celebras con energía una idea clara" },
  {
    id: "smug-bounce",
    name: "Rebote presumido",
    when: "sientes un orgullo ligero tras un buen argumento",
  },
  {
    id: "dizzy",
    name: "Mareo",
    when: "el planteamiento es confuso o demasiado enrevesado",
  },
  {
    id: "random",
    name: "Azar",
    when: "lanzas una propuesta inesperada o poco convencional",
  },
  { id: "sleep", name: "Dormir", when: "el debate se ha estancado" },
  {
    id: "wake",
    name: "Despertar",
    when: "retomas el debate con un enfoque nuevo",
  },
  // ---- Emociones fuertes (se apoyan en una expresión BoopFace)
  {
    id: "irritated",
    name: "Molestia",
    when: "algo del otro te molesta, pero contienes el enfado",
    base: "shake",
    tone: "angry",
  },
  {
    id: "frustrated",
    name: "Frustración",
    when: "repites tu argumento porque el otro no lo entiende o lo ignora",
    base: "refuse",
    tone: "angry",
  },
  {
    id: "shout",
    name: "Gritar",
    when: "alzas la voz para rebatir con mucha energía una idea que te parece falsa",
    base: "angry",
    tone: "furious",
  },
  {
    id: "furious",
    name: "Furia",
    when: "estás indignado de verdad: lo que ha dicho el otro te parece inaceptable",
    base: "angry",
    tone: "furious",
  },
  {
    id: "disappointed",
    name: "Decepción",
    when: "esperabas un argumento mejor del otro o de ti mismo",
    base: "bored",
    tone: "sad",
  },
  {
    id: "sad",
    name: "Tristeza",
    when: "lo que se discute te apena o reconoces con pesar una consecuencia negativa",
    base: "failure",
    tone: "sad",
  },
  {
    id: "cry",
    name: "Llanto",
    when: "te sientes derrotado o muy afectado por lo que se ha dicho",
    base: "failure",
    tone: "crying",
  },
  {
    id: "nervous",
    name: "Nervios",
    when: "te han pillado en una contradicción y respondes inseguro",
    base: "wary",
    tone: "nervous",
  },
  {
    id: "laugh",
    name: "Risa",
    when: "algo te hace gracia o la propuesta del otro te parece absurda con humor",
    base: "success",
    tone: "happy",
  },
] as const satisfies readonly {
  id: string
  name: string
  when: string
  /** Expresión BoopFace sobre la que se construye (si el id no es una de ellas). */
  base?: BoopFaceAction
  tone?: Tone
}[]

export type Expression = (typeof EXPRESSIONS)[number]["id"]

type Entry = (typeof EXPRESSIONS)[number]
const BY_ID = new Map<string, Entry>(EXPRESSIONS.map((e) => [e.id, e]))

/** Expresión de BoopFace que se reproduce para `id` (la propia o su `base`). */
export function boopAction(id: Expression): BoopFaceAction {
  const e = BY_ID.get(id)
  return (e && "base" in e ? e.base : id) as BoopFaceAction
}

/**
 * Tono de una expresión: las emociones fuertes lo traen; de las de BoopFace,
 * las de enfado, alegría o pena tienen el suyo y el resto es calmado.
 */
export function toneOf(id: Expression): Tone {
  const e = BY_ID.get(id)
  if (e && "tone" in e) return e.tone
  switch (id) {
    case "angry":
    case "refuse":
      return "angry"
    case "failure":
      return "sad"
    case "wary":
      return "nervous"
    case "success":
    case "bounce":
    case "smug-bounce":
    case "love":
      return "happy"
    default:
      return "calm"
  }
}

/** Nombre y símbolo de cada tono (para las tarjetas y el indicador de ánimo). */
export const TONE_LABEL: Record<Tone, { name: string; icon: string }> = {
  calm: { name: "Tranquilo", icon: "●" },
  angry: { name: "Enfadado", icon: "💢" },
  furious: { name: "Furioso", icon: "🔥" },
  sad: { name: "Triste", icon: "💧" },
  crying: { name: "Llorando", icon: "😢" },
  happy: { name: "Contento", icon: "✨" },
  nervous: { name: "Nervioso", icon: "💦" },
}

export const EXPRESSION_IDS = EXPRESSIONS.map((e) => e.id) as Expression[]

/** Expresión que se usa si el modelo no devuelve una válida. */
export const FALLBACK_EXPRESSION: Expression = "idle"

export function isExpression(value: unknown): value is Expression {
  return (
    typeof value === "string" && (EXPRESSION_IDS as string[]).includes(value)
  )
}

/** Valida `expresion`: si falta o no está en el catálogo, devuelve "idle". */
export function normalizeExpression(value: unknown): {
  expresion: Expression
  valid: boolean
} {
  const v = typeof value === "string" ? value.trim().toLowerCase() : value
  return isExpression(v)
    ? { expresion: v, valid: true }
    : { expresion: FALLBACK_EXPRESSION, valid: false }
}

export function expressionName(id: Expression): string {
  return EXPRESSIONS.find((e) => e.id === id)?.name ?? id
}

/** Catálogo para los prompts: "- wary: pones en duda…". */
export const EXPRESSION_GUIDE = EXPRESSIONS.map(
  (e) => `- ${e.id}: ${e.when}`
).join("\n")
