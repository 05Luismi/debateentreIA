# Mesa de debate IA · OpenAI vs Mistral, moderado por DeepSeek

Proyecto de 0612 / 0613. Debate de **3 rondas** (6 intervenciones). En cada ronda hablan OpenAI y Mistral, por este orden, y al final la moderadora presenta la conclusión:

| Papel | IA | Personalidad | Prompt |
| --- | --- | --- | --- |
| Participante 1 | **OpenAI** | elegible (por defecto Analítica) | [lib/prompts/index.ts](lib/prompts/index.ts) |
| Participante 2 | **Mistral** | elegible (por defecto Escéptica) | [lib/prompts/index.ts](lib/prompts/index.ts) |
| Moderadora | **DeepSeek** (local, Ollama) | Iris · neutral | [lib/prompts/iris.ts](lib/prompts/iris.ts) |

**Personalidades** (identificador → cómo argumenta): `analitica`, `esceptica`, `pragmatica`, `creativa`, `empatica`, `estratega`, `pedagogica`, `conciliadora`. El cliente envía a la API el identificador de cada perfil; el servidor lo valida y pone las instrucciones de esa personalidad como mensaje `system` del participante correspondiente. Al terminar, Iris presenta **acuerdos**, **desacuerdos** y una **cuestión abierta** (JSON).

### La tarjeta

- **Configuración**: un selector por participante (OpenAI y Mistral) con la descripción de la personalidad elegida, y la pregunta. Una pregunta vacía o con solo espacios no genera ninguna petición; el envío se desactiva mientras se genera el debate.
- **Intervenciones**: se recorren turno a turno con **Anterior** / **Siguiente**, el contador «Turno 2 de 6», el **filtro por participante** (Todos / OpenAI / Mistral), la línea de turnos numerados y **Reproducir / Pausar** (se detiene en el último turno o al iniciar otro debate). Cada intervención muestra quién habla, su personalidad y la ronda. Todo se hace con los datos ya recibidos; mientras DeepSeek prepara la conclusión ya se pueden recorrer.
- **Cierre**: la conclusión de la moderadora aparece destacada. Si algo falla, **Reintentar** conserva la pregunta, las personalidades y los turnos ya recibidos. Un debate nuevo reinicia el turno, el filtro y la reproducción.
- **Teclado**: Tab recorre los controles (foco siempre visible), ← / → cambian de turno y Esc detiene el debate.
- **Filtro Iris**: la conclusión de la moderadora es el último turno del recorrido («Turno 7 de 7»), con un botón que lleva a la conclusión completa.

### Avatares y expresiones

Tres avatares 3D con la cara [BoopFace](https://github.com/CX-ArtLab/BoopFace) original como visor, con un estilo común (visor negro con ojos de luz, cuerpo chibi) y una identidad propia:

| Avatar | Modelo | Identidad |
| --- | --- | --- |
| Robot con armadura negra y luces verdes | OpenAI | participante |
| Zorro de tela naranja y negro | Mistral | participante |
| Zorro azul y blanco con capucha | DeepSeek (Iris) | **Moderadora** |

- **La personalidad** la elige el usuario antes del debate. **La expresión** la decide el modelo en cada intervención: cada participante responde `{"texto": "...", "expresion": "..."}` y DeepSeek añade `expresion` a su conclusión. El catálogo y cuándo usar cada valor están en [lib/expressions.ts](lib/expressions.ts) y se incluyen en los prompts ([lib/prompts/index.ts](lib/prompts/index.ts), [lib/prompts/iris.ts](lib/prompts/iris.ts)).
- **Validación en el servidor**: si `expresion` falta o no está en el catálogo, se conserva el texto y se usa `idle`. El servidor añade `modelo` y `personalidad` a partir de la configuración. Turno que recibe la interfaz:
  `{ "modelo": "mistral", "personalidad": "esceptica", "texto": "…", "expresion": "wary", "expresionValida": true, … }`
- **Reproducción**: al mostrar un turno (al llegar, al avanzar, al retroceder, al filtrar o con Reproducir), la interfaz ejecuta `avatar.play(turno.expresion)` en el avatar de ese modelo ([components/debate.tsx](components/debate.tsx), efecto «expresiones»). Cada tarjeta de turno muestra la expresión («Expresión: Recelo `wary`»).
- **Turno activo**: el asiento de quien habla (o del turno visible) se hunde y muestra la etiqueta de texto «● Hablando» / «● En turno», que no depende de ninguna animación (movimiento reducido).
- **Modo prueba · 37 expresiones**: botón en «Intervenciones». Carga un debate de ejemplo ([lib/demo.ts](lib/demo.ts)) con un turno por cada una de las 37 expresiones (las 28 de BoopFace y 9 emociones fuertes: molestia, frustración, gritar, furia, decepción, tristeza, llanto, nervios y risa), repartidos entre los tres avatares, sin llamar a los modelos, y lo recorre con la misma lógica de reproducción que un debate real.
- **Fondo** ([components/backdrop.tsx](components/backdrop.tsx)): luces de los tres colores muy desenfocadas que se mueven despacio y un velo que oscurece los bordes, para que la tarjeta mande. Si añades `public/bg-loop.mp4`, se usa como vídeo en loop con desenfoque. Con movimiento reducido el fondo queda quieto y el vídeo no se muestra.

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # y rellena OPENAI_API_KEY y MISTRAL_API_KEY
ollama pull deepseek-r1:8b
npm run dev
```

Las claves solo existen en `.env.local` (ignorado por git) o en las variables de entorno de Vercel. Se leen en el servidor con `process.env` y no llevan el prefijo `NEXT_PUBLIC_`, así que nunca llegan al navegador. El registro del servidor tampoco las muestra.

## Arquitectura

- **Interfaz web** ([components/debate.tsx](components/debate.tsx)): coordina el debate en el navegador ([lib/stream-reply.ts](lib/stream-reply.ts)).
  - OpenAI → `POST /api/openai` · Mistral → `POST /api/mistral` (en el servidor, con la API key), con `{ question, profiles: { openai, mistral }, turns }`. Responden en NDJSON: `{"tipo":"delta","texto":"…"}` mientras se escribe y `{"tipo":"turno","turno":{…}}` con el turno validado.
  - DeepSeek (conclusión) → el **navegador** llama directamente a Ollama (`NEXT_PUBLIC_OLLAMA_URL`, por defecto `http://localhost:11434`), pidiendo JSON con un esquema, y envía la respuesta a **`POST /api/moderation`**, que la valida en el servidor (formato y `expresion`) y la identifica como `modelo: "deepseek"`.
  - Antes de empezar comprueba que Ollama responde, para no gastar llamadas de pago.
- **`/api/openai` y `/api/mistral`** ([lib/server/turn-route.ts](lib/server/turn-route.ts)): validan la pregunta, los perfiles y el historial, comprueban que es su turno y devuelven la intervención en streaming. Del historial solo aceptan el texto: quién habla y con qué perfil lo recalcula el servidor.
- **`POST /api/debate`** ([app/api/debate/route.ts](app/api/debate/route.ts)): ejecuta el debate entero **en el servidor** y devuelve **un JSON**. Es el endpoint de las pruebas del enunciado (llama a Ollama desde el servidor con `OLLAMA_URL`, así que se usa en local).
- Lógica compartida (validación, orden de turnos, mensajes, síntesis): [lib/debate.ts](lib/debate.ts) y [lib/profiles.ts](lib/profiles.ts).

### `POST /api/debate`

```json
{ "question": "¿Debería prohibirse el uso de IA en las pruebas prácticas de programación?", "profiles": { "openai": "analitica", "mistral": "esceptica" } }
```

Respuesta (`200`): `turns[]` con `{ modelo, personalidad, texto, expresion, expresionValida, index, round, speaker }` y, aparte, `moderation: { modelo: "deepseek", agreements[], disagreements[], openQuestion, expresion }`.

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
2. **Personalidades** (misma pregunta; cambia solo el perfil de Mistral: `esceptica` → `empatica`)
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/personalidad-cambiada.json"`
   Cómo llega la selección al modelo: `validateConfig` ([lib/debate.ts](lib/debate.ts)) valida `profiles.mistral`; `buildTurnMessages` pone `getProfilePrompt(perfil)` ([lib/prompts/index.ts](lib/prompts/index.ts)) como mensaje `system` de cada llamada a Mistral. El log muestra `perfil esceptica` / `perfil empatica`.
3. **Entrada inválida** → 400 y en el log `petición rechazada (400) sin llamar a ningún modelo`
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/invalida-pregunta-vacia.json"`
   `curl.exe -s -X POST http://localhost:3000/api/debate -H "Content-Type: application/json" --data-binary "@pruebas/invalida-perfil-desconocido.json"`
4. **Expresión de la moderadora validada en el servidor** (sin gastar llamadas): `expresion` válida, desconocida (`"bailar"` → `idle`) y ausente (→ `idle`). En el log aparece `expresion idle (falta o no está en el catálogo → idle)`.
   `curl.exe -s -X POST http://localhost:3000/api/moderation -H "Content-Type: application/json" --data-binary "@pruebas/moderacion-expresion-valida.json"`
   `curl.exe -s -X POST http://localhost:3000/api/moderation -H "Content-Type: application/json" --data-binary "@pruebas/moderacion-expresion-desconocida.json"`
   `curl.exe -s -X POST http://localhost:3000/api/moderation -H "Content-Type: application/json" --data-binary "@pruebas/moderacion-sin-expresion.json"`
5. **Las 37 expresiones**: en la web, botón **Modo prueba · 37 expresiones**. Recorre los turnos con Anterior / Siguiente (o Reproducir) y comprueba que cada avatar reproduce la expresión que indica su tarjeta.
6. **Ollama no disponible**: cierra Ollama (bandeja → *Quit Ollama*) y repite la prueba 1 → `503` con `stage: "ollama"`, sin llamar a OpenAI ni a Mistral. Vuelve a abrirlo y repite: se completa.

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
- Lo que va al navegador es visible: los prompts de las personalidades, `NEXT_PUBLIC_OLLAMA_URL` y `NEXT_PUBLIC_OLLAMA_MODEL`. Las API keys **no**.
- Alternativa para que la app pública use siempre tu Ollama: exponerlo con un túnel protegido (Cloudflare Tunnel o ngrok, con token) y que el servidor lo llame vía `OLLAMA_URL`, o alojar Ollama en un servidor propio con GPU.
