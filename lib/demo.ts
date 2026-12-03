// Modo de prueba: un debate de ejemplo con un turno por cada expresión del
// catálogo (las 28 de BoopFace y las emociones fuertes), repartidos entre OpenAI, Mistral e Iris (DeepSeek).
// Se carga sin llamar a ningún modelo y se recorre con la MISMA lógica de
// reproducción que el debate real (components/debate.tsx: al mostrar un turno
// se ejecuta avatar.play(turno.expresion) en el avatar de su modelo).
import { EXPRESSION_IDS, type Expression } from "@/lib/expressions"
import {
  MEDIATOR,
  MEDIATOR_NAME,
  PROVIDER_LABEL,
  type DebateTurn,
  type DebaterId,
  type Moderation,
  type ProfileId,
  type Provider,
} from "@/lib/profiles"

export const DEMO_QUESTION =
  "¿Debería prohibirse el uso de IA en las pruebas prácticas de programación?"

export const DEMO_PROFILES: Record<DebaterId, ProfileId> = {
  openai: "analitica",
  mistral: "esceptica",
}

/** [quién habla, expresión, texto] de cada turno (el último es la conclusión de Iris). */
const SCRIPT: [Provider, Expression, string][] = [
  [
    "ollama",
    "bow",
    "Bienvenidos. Hoy debatimos si conviene prohibir la IA en las pruebas prácticas de programación. Abre OpenAI.",
  ],
  [
    "openai",
    "think",
    "Antes de responder separo dos cosas: qué mide la prueba y qué herramientas usará el alumno en su trabajo real.",
  ],
  [
    "mistral",
    "wary",
    "¿Seguro que esas dos cosas se pueden separar? Necesito un ejemplo concreto antes de aceptarlo.",
  ],
  [
    "openai",
    "inspect",
    "Ejemplo: en una prueba de algoritmos la IA resuelve el ejercicio entero; en una de depuración solo sugiere pistas.",
  ],
  [
    "mistral",
    "affirm",
    "Ese ejemplo me convence: no todas las pruebas se ven afectadas por igual.",
  ],
  [
    "openai",
    "idle",
    "Entonces, como conclusión parcial, la prohibición debería depender del tipo de prueba.",
  ],
  [
    "mistral",
    "shake",
    "No tan rápido. Que dependa del tipo de prueba no dice nada sobre cómo vigilarlo.",
  ],
  [
    "openai",
    "ponder",
    "Sopeso las opciones: vigilancia estricta, pruebas orales o permitir la IA y evaluar el razonamiento.",
  ],
  [
    "mistral",
    "refuse",
    "La vigilancia estricta no la acepto: es cara y convierte el aula en un control policial.",
  ],
  [
    "openai",
    "observe",
    "Fíjate en algo que nadie ha dicho: muchas empresas ya hacen entrevistas técnicas con la IA permitida.",
  ],
  [
    "mistral",
    "surprise",
    "¿De verdad? No lo sabía. Si es así, cambia bastante el planteamiento.",
  ],
  [
    "ollama",
    "input",
    "Tomo nota del primer punto en común: la prueba debería parecerse al trabajo real.",
  ],
  ["openai", "smug", "Justo lo que vengo defendiendo desde el principio."],
  [
    "mistral",
    "angry",
    "Eso no es justo: has matizado tu postura dos veces y ahora presumes de coherencia.",
  ],
  [
    "openai",
    "irritated",
    "Matizar no es contradecirse. Me molesta que lo presentes así.",
  ],
  [
    "mistral",
    "shout",
    "¡Pues lo es! ¡En la primera ronda dijiste una cosa y ahora otra distinta!",
  ],
  [
    "openai",
    "frustrated",
    "Te lo repito por tercera vez: cambié el ejemplo, no la postura.",
  ],
  [
    "mistral",
    "furious",
    "¡Es inaceptable que llames «ejemplo» a cambiar de opinión delante de todos!",
  ],
  [
    "openai",
    "nervous",
    "Bueno… puede que en la primera ronda no me explicara del todo bien…",
  ],
  [
    "openai",
    "failure",
    "Tienes razón, me expresé mal en la primera ronda y lo reconozco.",
  ],
  ["mistral", "love", "Así sí se puede debatir: me encanta que lo reconozcas."],
  [
    "openai",
    "wink",
    "Te devolveré el favor el día que seas tú quien se equivoque.",
  ],
  [
    "mistral",
    "bored",
    "Volvamos al tema, que ya estamos repitiendo los mismos argumentos.",
  ],
  [
    "ollama",
    "waiting-spin",
    "Doy un momento a ambos para ordenar las ideas antes de la última ronda.",
  ],
  [
    "openai",
    "waiting-wrap",
    "Retomo el punto inicial desde el otro lado: ¿y si el problema no es la IA, sino el formato del examen?",
  ],
  [
    "mistral",
    "waiting-wave",
    "Veo tres salidas: examen oral, proyecto con defensa o prueba sin conexión. Aún no me decido.",
  ],
  [
    "openai",
    "dizzy",
    "Tantas combinaciones me marean; necesitamos un criterio sencillo para elegir.",
  ],
  [
    "mistral",
    "random",
    "Propuesta inesperada: que cada alumno sortee si su prueba será con IA o sin ella.",
  ],
  [
    "openai",
    "laugh",
    "¡Un sorteo! Reconozco que me ha hecho gracia, pero no lo veo serio.",
  ],
  [
    "mistral",
    "disappointed",
    "Vaya. Esperaba que al menos lo pensaras un poco antes de reírte.",
  ],
  [
    "ollama",
    "sad",
    "Me apena que, tras tanto rato, todavía no haya una propuesta compartida.",
  ],
  [
    "openai",
    "cry",
    "Siento que todo lo que he propuesto se ha quedado en nada…",
  ],
  [
    "ollama",
    "sleep",
    "El debate se ha estancado en las propuestas. Hacemos una pausa.",
  ],
  [
    "ollama",
    "wake",
    "Retomamos con una pregunta nueva: ¿qué competencia queremos certificar exactamente?",
  ],
  [
    "openai",
    "bounce",
    "¡Esa pregunta lo aclara todo: hay que certificar el razonamiento, no la memoria!",
  ],
  [
    "mistral",
    "smug-bounce",
    "Y la defensa oral, que propuse yo, es la mejor forma de comprobarlo.",
  ],
]

/** Expresión de la conclusión (la última del recorrido). */
const CONCLUSION_EXPRESSION: Expression = "success"

export const DEMO_TURNS: DebateTurn[] = SCRIPT.map(
  ([provider, expresion, text], index) => ({
    index,
    round: Math.min(3, Math.floor((index * 3) / SCRIPT.length) + 1),
    role: provider === MEDIATOR ? "moderator" : "debater",
    provider,
    profile: provider === MEDIATOR ? null : DEMO_PROFILES[provider],
    speaker: provider === MEDIATOR ? MEDIATOR_NAME : PROVIDER_LABEL[provider],
    text,
    expresion,
  })
)

export const DEMO_MODERATION: Moderation = {
  provider: MEDIATOR,
  modelo: "deepseek",
  speaker: `${MEDIATOR_NAME} · ${PROVIDER_LABEL[MEDIATOR]}`,
  expresion: CONCLUSION_EXPRESSION,
  agreements: [
    "La prueba debería parecerse al trabajo real del programador.",
    "Lo que hay que certificar es el razonamiento, no la memoria.",
  ],
  disagreements: [
    "OpenAI acepta la IA en algunas pruebas; Mistral prefiere la defensa oral.",
    "Mistral rechaza la vigilancia estricta; OpenAI la mantiene como opción.",
  ],
  openQuestion:
    "¿Cómo se evalúa el razonamiento de forma justa en grupos grandes?",
}

// Comprobación: entre los turnos y la conclusión aparecen todas las expresiones, una vez cada una.
const used = [...SCRIPT.map(([, e]) => e), CONCLUSION_EXPRESSION]
if (
  used.length !== EXPRESSION_IDS.length ||
  EXPRESSION_IDS.some((id) => !used.includes(id))
) {
  throw new Error(
    `El debate de ejemplo debe usar las ${EXPRESSION_IDS.length} expresiones una vez`
  )
}
