import type { BoopFaceAction } from "boopface"

/** Tono de un mensaje del debate, deducido por palabras clave. */
export type Mood =
  | "attack"
  | "praise"
  | "agree"
  | "disagree"
  | "question"
  | "excited"
  | "neutral"

/** Palabras clave por tono (en minúsculas y sin tildes). */
const KEYWORDS: Record<Exclude<Mood, "neutral" | "question">, string[]> = {
  attack: [
    "absurd",
    "ridicul",
    "falso",
    "falsa",
    "mentira",
    "demagog",
    "falacia",
    "ingenu",
    "disparate",
    "sin sentido",
    "irresponsable",
    "populis",
    "manipul",
    "te equivocas",
    "se equivoca",
    "estas equivocad",
    "no tiene ningun",
  ],
  praise: [
    "buen punto",
    "tienes razon",
    "tiene razon",
    "interesante",
    "valido",
    "valida",
    "acertad",
    "reconozco",
    "excelente",
    "me parece bien",
    "gran aporte",
  ],
  agree: [
    "de acuerdo",
    "coincido",
    "coincidimos",
    "compartimos",
    "comparto",
    "estoy con",
    "en eso",
    "consenso",
    "punto en comun",
    "ambos",
    "acuerdo",
  ],
  disagree: [
    "no estoy de acuerdo",
    "discrepo",
    "no comparto",
    "sin embargo",
    "al contrario",
    "no es cierto",
    "no es asi",
    "pero ",
    "olvidas",
    "ignoras",
    "aunque",
    "en cambio",
  ],
  excited: [
    "!",
    "increible",
    "sorprend",
    "fundamental",
    "clave",
    "urgente",
    "imprescindible",
  ],
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")

const count = (text: string, words: string[]) =>
  words.reduce((n, w) => n + (text.split(w).length - 1), 0)

export type Tone = {
  mood: Mood
  /** 0.5 (suave) … 1.5 (muy intensa) */ power: number
}

/** Lee el tono dominante de un mensaje y lo intenso que es. */
export function readTone(text: string): Tone {
  const t = normalize(text)
  // "no estoy de acuerdo" contiene "de acuerdo": se descuenta del acuerdo.
  const notAgree = count(t, ["no estoy de acuerdo", "no comparto"])
  const score: Record<Mood, number> = {
    attack: count(t, KEYWORDS.attack) * 2,
    praise: count(t, KEYWORDS.praise) * 1.5,
    agree: Math.max(0, count(t, KEYWORDS.agree) - notAgree * 2),
    disagree: count(t, KEYWORDS.disagree),
    question: count(t, ["?"]) * 1.2,
    excited: count(t, KEYWORDS.excited) * 0.8,
    neutral: 0.5,
  }
  const mood = (Object.keys(score) as Mood[]).reduce(
    (best, m) => (score[m] > score[best] ? m : best),
    "neutral"
  )
  // Más palabras del mismo tono y más exclamaciones = reacción más fuerte.
  const shouts = count(t, ["!"]) + (text.match(/[A-ZÁÉÍÓÚÑ]{4,}/g)?.length ?? 0)
  const power = Math.min(
    1.5,
    Math.max(0.5, 0.6 + score[mood] * 0.18 + shouts * 0.08)
  )
  return { mood, power }
}

/** Lee el tono dominante de un mensaje. */
export const readMood = (text: string): Mood => readTone(text).mood

/** Cara de quien acaba de hablar, según lo que ha dicho. */
const REPLY: Record<Mood, BoopFaceAction> = {
  attack: "smug",
  praise: "wink",
  agree: "affirm",
  disagree: "shake",
  question: "ponder",
  excited: "bounce",
  neutral: "affirm",
}

/** Cara de quien recibe el comentario, según su tono. */
const RECEIVED: Record<Mood, BoopFaceAction> = {
  attack: "angry",
  praise: "love",
  agree: "success",
  disagree: "wary",
  question: "think",
  excited: "surprise",
  neutral: "inspect",
}

export const replyAction = (mood: Mood) => REPLY[mood]
export const receivedAction = (mood: Mood) => RECEIVED[mood]

/** Nombre del tono para mostrarlo junto a cada mensaje. */
export const MOOD_LABEL: Record<Mood, string> = {
  attack: "ataque",
  praise: "elogio",
  agree: "acuerdo",
  disagree: "desacuerdo",
  question: "pregunta",
  excited: "énfasis",
  neutral: "argumento",
}
