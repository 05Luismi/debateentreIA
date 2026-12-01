# Mesa de debate IA · DeepSeek vs OpenAI, mediado por Mistral

Proyecto de 0612 / 0613. Debate de **5 rondas**. En cada ronda hablan, por este orden:

| Papel | IA | Persona por defecto | Prompt |
| --- | --- | --- | --- |
| Contendiente 1 | **DeepSeek** (local, Ollama) | Ágora · izquierda | [lib/prompts/agora.ts](lib/prompts/agora.ts) |
| Contendiente 2 | **OpenAI** | Ferrán · derecha | [lib/prompts/ferran.ts](lib/prompts/ferran.ts) |
| Mediadora | **Mistral** | Iris · busca el acuerdo | [lib/prompts/iris.ts](lib/prompts/iris.ts) |

La personalidad de cada contendiente se puede cambiar (`agora`, `ferran`, `clara`). Las respuestas son concisas (~50 palabras). Iris, al final de cada ronda, señala un punto común y propone un compromiso. En la ronda 5 hace el **balance final**: **acuerdos**, **desacuerdos** y una **cuestión abierta** (JSON).

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # y rellena OPENAI_API_KEY y MISTRAL_API_KEY
ollama pull deepseek-r1:8b
npm run dev
```

Las claves solo existen en `.env.local` (ignorado por git) o en las variables de entorno de Vercel. Se leen en el servidor con `process.env` y no llevan el prefijo `NEXT_PUBLIC_`, así que nunca llegan al navegador. El registro del servidor tampoco las muestra.

## Arquitectura

- **Interfaz web** ([components/debate.tsx](components/debate.tsx)): coordina el debate en el navegador con `streamReply(provider, estado, signal)` ([lib/stream-reply.ts](lib/stream-reply.ts)).
  - DeepSeek → el **navegador** llama directamente a Ollama (`NEXT_PUBLIC_OLLAMA_URL`, por defecto `http://localhost:11434`).
  - OpenAI → `POST /api/openai` · Mistral → `POST /api/mistral` (en el servidor, con la API key).
  - Antes de empezar comprueba que Ollama responde, para no gastar llamadas de pago.
- **`/api/openai` y `/api/mistral`** ([lib/server/turn-route.ts](lib/server/turn-route.ts)): validan la pregunta, los perfiles y el historial, comprueban que es su turno y devuelven el texto en streaming (o el balance final en JSON). Del historial solo aceptan el texto: quién habla y con qué perfil lo recalcula el servidor.
- **`POST /api/debate`** ([app/api/debate/route.ts](app/api/debate/route.ts)): ejecuta el debate entero **en el servidor** y devuelve **un JSON**. Es el endpoint de las pruebas del enunciado (llama a Ollama desde el servidor con `OLLAMA_URL`, así que se usa en local).
- Lógica compartida (validación, orden de turnos, mensajes, síntesis): [lib/debate.ts](lib/debate.ts) y [lib/profiles.ts](lib/profiles.ts).

### `POST /api/debate`

```json
{ "question": "¿Debería el Estado limitar el precio del alquiler?", "profiles": { "ollama": "agora", "openai": "ferran" } }
```

Respuesta (`200`): `turns[]` con `{ index, round, role: "debater" | "mediator", provider, profile, speaker, text }` y, aparte, `moderation: { agreements[], disagreements[], openQuestion }`.

Errores controlados: `{ "ok": false, "error": { "stage", "kind", "message" }, "turns": [...] }`

| `stage` | Cuándo | HTTP |
| --- | --- | --- |
| `validation` | pregunta vacía, perfil desconocido, JSON roto, turno equivocado | 400 |
| `ollama` | Ollama apagado / sin el modelo / timeout | 503 / 504 / 502 |
| `openai`, `mistral` | sin clave, error HTTP, timeout, sin conexión | 503 / 502 / 504 |

## Pruebas para la entrega

Con `npm run dev` arrancado (en PowerShell usa `curl.exe`). En la terminal de `npm run dev` aparece una línea por llamada (`→` petición, `←` respuesta) con proveedor, modelo, ronda y perfil, sin credenciales.

1. **Debate completo**
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/debate-completo.json"`
2. **Personalidades** (cambia solo el perfil de OpenAI: `ferran` → `clara`)
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/personalidad-cambiada.json"`
   Cómo llega la selección al modelo: `validateConfig` ([lib/debate.ts](lib/debate.ts)) valida `profiles.openai`; `buildTurnMessages` pone `getProfilePrompt(perfil)` ([lib/prompts/index.ts](lib/prompts/index.ts)) como mensaje `system` de cada llamada a OpenAI. El log muestra `perfil ferran` / `perfil clara`.
3. **Entrada inválida** → 400 y en el log `petición rechazada (400) sin llamar a ningún modelo`
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/invalida-pregunta-vacia.json"`
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/invalida-perfil-desconocido.json"`
4. **Ollama no disponible**: cierra Ollama (bandeja → *Quit Ollama*) y repite la prueba 1 → `503` con `stage: "ollama"`, sin llamar a OpenAI ni a Mistral. Vuelve a abrirlo y repite: se completa.

## Vercel y Ollama

**Por qué fallaba:** en Vercel las rutas `/api` se ejecutan en los servidores de Vercel, y allí `localhost` es esa máquina, no tu ordenador. Por eso la web ahora llama a Ollama **desde el navegador**, que sí está en tu ordenador.

**Configurar Ollama para aceptar la web de Vercel (CORS)** — en Windows (PowerShell), cambiando la URL por la tuya:

```powershell
setx OLLAMA_ORIGINS "https://tu-app.vercel.app,http://localhost:3000"
# Cierra Ollama desde la bandeja del sistema y vuelve a abrirlo para que lea la variable.
```

Comprobarlo (debe aparecer la cabecera `Access-Control-Allow-Origin`):

```powershell
curl.exe -i -X OPTIONS http://localhost:11434/api/chat -H "Origin: https://tu-app.vercel.app" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type"
```

En Vercel añade `OPENAI_API_KEY` y `MISTRAL_API_KEY` (Settings → Environment Variables) y vuelve a desplegar.

**Limitaciones:**

- Solo funciona para quien tenga Ollama abierto **en su propio ordenador**, con el modelo descargado y `OLLAMA_ORIGINS` configurado. Para cualquier otro visitante, DeepSeek fallará con un error claro.
- Navegadores: Chrome/Edge y Firefox permiten que una web `https` llame a `http://localhost` (Chrome puede pedir permiso de "acceso a la red local"). Safari lo bloquea.
- Lo que va al navegador es visible: los prompts de las personas, `NEXT_PUBLIC_OLLAMA_URL` y `NEXT_PUBLIC_OLLAMA_MODEL`. Las API keys **no**.
- Alternativa para que la app pública use siempre tu Ollama: exponerlo con un túnel protegido (Cloudflare Tunnel o ngrok, con token) y que el servidor lo llame vía `OLLAMA_URL`, o alojar Ollama en un servidor propio con GPU.
