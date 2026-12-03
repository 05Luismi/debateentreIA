/**
 * Fondo de la página: luces de los tres avatares (verde OpenAI, azul DeepSeek,
 * naranja Mistral) muy desenfocadas que se mueven despacio, como un vídeo en
 * loop con blur, y un velo que oscurece los bordes para que la tarjeta de chat
 * mande. Si existe public/bg-loop.mp4 se usa ese vídeo, también desenfocado.
 * Con movimiento reducido todo queda quieto y el vídeo no se muestra.
 */
export function Backdrop({ video }: { video: string | null }) {
  return (
    <div aria-hidden className="backdrop">
      {video && (
        <video
          className="backdrop-video"
          src={video}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
        />
      )}
      <span className="aurora aurora-openai" />
      <span className="aurora aurora-deepseek" />
      <span className="aurora aurora-mistral" />
      <span className="backdrop-veil" />
    </div>
  )
}
