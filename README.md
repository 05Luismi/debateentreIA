# Mesa de debate IA · OpenAI vs Mistral, moderado por DeepSeek (Ollama)

Proyecto de 0612 / 0613. Un único servicio (`POST /api/debate`) coordina el debate en el servidor:

1. **Valida** la pregunta y la personalidad elegida para cada participante (antes de llamar a ningún modelo).
2. Comprueba que **Ollama** está disponible (para no gastar llamadas de pago si la mediadora no puede intervenir).
3. **5 rondas**. En cada una hablan **OpenAI** y **Mistral** (APIs reales, respuestas de ~50 palabras) y después **DeepSeek** (local, vía Ollama) como mediadora *Iris*: señala un punto común, propone un compromiso y les pregunta si lo aceptan. Cada modelo recibe el prompt de su perfil + las reglas del turno + el historial (sus turnos como `assistant`, los de los demás como `user`).
4. En la ronda 5, tras los dos contendientes, la mediadora hace el **balance final** con salida JSON estructurada: **acuerdos**, **desacuerdos** y una **cuestión abierta**.
5. Devuelve un **JSON** con los turnos (quién habla, su papel y el texto) y la síntesis en un campo aparte (`moderation`).

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # y rellena OPENAI_API_KEY y MISTRAL_API_KEY
ollama pull deepseek-r1:8b
ollama serve                 # si no está ya corriendo
npm run dev
```

Las claves solo existen en `.env.local` (ignorado por git) y se leen en el servidor con `process.env`. No llevan el prefijo `NEXT_PUBLIC_`, por lo que Next.js nunca las incluye en el código del navegador. El registro del servidor tampoco las muestra.

## API

`POST /api/debate`

```json
{
  "question": "¿Debería el Estado limitar el precio del alquiler?",
  "profiles": { "openai": "ferran", "mistral": "agora" }
}
```

- `profiles.openai` / `profiles.mistral`: `agora` (izquierda), `ferran` (derecha), `clara` (centro).
- Con `?stream=1` la respuesta es NDJSON (un evento por línea: `speaking`, `turn`, `done` / `error`); la interfaz lo usa para mostrar los turnos en directo. Sin el parámetro se devuelve un único JSON.

Respuesta correcta (`200`):

```json
{
  "ok": true,
  "id": "3f9a1c2b",
  "question": "...",
  "rounds": 5,
  "participants": [{ "provider": "openai", "model": "...", "profile": "ferran", "speaker": "Ferrán" }, ...],
  "turns": [
    { "index": 0, "round": 1, "role": "debater", "provider": "openai", "model": "...", "profile": "ferran", "speaker": "Ferrán", "text": "..." },
    { "index": 1, "round": 1, "role": "debater", "provider": "mistral", "model": "...", "profile": "agora", "speaker": "Ágora", "text": "..." },
    { "index": 2, "round": 1, "role": "mediator", "provider": "ollama", "model": "deepseek-r1:8b", "profile": null, "speaker": "Iris", "text": "..." }
  ],
  "moderation": {
    "provider": "ollama", "model": "deepseek-r1:8b", "speaker": "Iris · mediadora (DeepSeek (Ollama))",
    "agreements": ["..."], "disagreements": ["..."], "openQuestion": "..."
  },
  "durationMs": 54321
}
```

Errores controlados: `{ "ok": false, "error": { "stage", "kind", "message" }, "turns": [...] }`

| `stage`      | Cuándo                                         | HTTP |
| ------------ | ---------------------------------------------- | ---- |
| `validation` | pregunta vacía, perfil desconocido, JSON roto  | 400  |
| `openai`     | error HTTP / timeout / sin conexión / sin clave | 502 / 504 / 503 |
| `mistral`    | ídem                                           | 502 / 504 / 503 |
| `ollama`     | Ollama apagado, sin el modelo, timeout, JSON inválido | 503 / 504 / 502 |

`kind` concreta el fallo: `invalid_input`, `config`, `timeout`, `unavailable`, `http`, `invalid`. Si el fallo ocurre a mitad de debate, `turns` incluye los turnos que sí se generaron.

## Pruebas para la entrega

Con `npm run dev` arrancado, desde la carpeta del proyecto (PowerShell o bash; en PowerShell usa `curl.exe`):

**1. Debate completo** — muestra los turnos reales y la síntesis; en la terminal de `npm run dev` aparecen las llamadas (→ petición, ← respuesta) a OpenAI, Mistral y Ollama/DeepSeek en cada ronda, sin credenciales.

```bash
curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/debate-completo.json"
```

**2. Personalidades** — misma pregunta cambiando solo el perfil de OpenAI (`ferran` → `clara`):

```bash
curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/personalidad-cambiada.json"
```

Cómo llega la selección al modelo: `profiles.openai` se valida en `validateConfig` ([lib/server/debate.ts](lib/server/debate.ts)), `getProfilePrompt` ([lib/server/prompts.ts](lib/server/prompts.ts)) obtiene el prompt de ese perfil y `buildMessages` lo coloca como mensaje `system` de cada llamada a OpenAI, junto con las reglas del turno. El log muestra `perfil ferran` / `perfil clara` en cada turno.

**3. Entrada inválida** — responde 400 y el log muestra `petición rechazada (400) sin llamar a ningún modelo`:

```bash
curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/invalida-pregunta-vacia.json"
curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/invalida-perfil-desconocido.json"
```

**4. Ollama no disponible** — cierra Ollama (icono de la bandeja → *Quit Ollama*, o `taskkill /IM ollama.exe /F` en Windows) y repite la prueba 1: responde `503` con `stage: "ollama"`, `kind: "unavailable"`, sin llamar a OpenAI ni a Mistral. Vuelve a abrir Ollama (`ollama serve`) y repite: el debate se completa.

## Estructura

- [app/api/debate/route.ts](app/api/debate/route.ts) — endpoint: valida, ejecuta y traduce errores a respuestas JSON.
- [lib/server/debate.ts](lib/server/debate.ts) — validación, rondas, mensajes por turno, mediación y síntesis final.
- [lib/server/providers.ts](lib/server/providers.ts) — clientes de OpenAI, Mistral y Ollama con timeouts, errores tipados y registro.
- [lib/server/prompts.ts](lib/server/prompts.ts) — prompts de los perfiles y de la moderadora (solo servidor).
- [lib/profiles.ts](lib/profiles.ts) — catálogo de perfiles y tipos de la respuesta (compartido con el cliente, sin prompts).
- [components/debate.tsx](components/debate.tsx) — interfaz: selección de perfiles, turnos y síntesis.
