import sharp from 'sharp'
import { config } from '../config.ts'
import { billImage } from './llm.ts'

const workflow = (prompt: string, width: number, height: number, seed: number) => ({
  '1': { class_type: 'UNETLoader', inputs: { unet_name: config.comfy.model, weight_dtype: 'default' } },
  '2': { class_type: 'CLIPLoader', inputs: { clip_name: config.comfy.textEncoder, type: 'lumina2' } },
  '3': { class_type: 'VAELoader', inputs: { vae_name: config.comfy.vae } },
  '4': { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3 } },
  '5': { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: prompt } },
  '6': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['5', 0] } },
  '7': { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: 1 } },
  '8': {
    class_type: 'KSampler',
    inputs: { model: ['4', 0], positive: ['5', 0], negative: ['6', 0], latent_image: ['7', 0], seed, steps: 8, cfg: 1, sampler_name: 'res_multistep', scheduler: 'simple', denoise: 1 },
  },
  '9': { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
  '10': { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: 'ouroboros' } },
})

const spritePrompt = (subject: string) =>
  `Pixel art style. A game sprite of ${subject}, clear silhouette, limited colour palette, plain white background, centered, no text, no shadow`

const spriteWorkflow = (subject: string, seed: number) => ({
  ...workflow(spritePrompt(subject), 1024, 1024, seed),
  '11': { class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: config.comfy.backgroundModel } },
  '12': { class_type: 'RemoveBackground', inputs: { bg_removal_model: ['11', 0], image: ['9', 0] } },
  '13': { class_type: 'ThresholdMask', inputs: { mask: ['12', 0], value: 0.5 } },
  '14': { class_type: 'InvertMask', inputs: { mask: ['13', 0] } },
  '15': { class_type: 'JoinImageWithAlpha', inputs: { image: ['9', 0], alpha: ['14', 0] } },
  '10': { class_type: 'SaveImage', inputs: { images: ['15', 0], filename_prefix: 'ouroboros' } },
})

export const SPRITE_SIZES = [32, 64, 128]

export async function pixelate(cutout: Buffer, size: number): Promise<Buffer> {
  const trimmed = await sharp(cutout).trim().toBuffer()
  const sprite = await sharp(trimmed).resize(size, size, { fit: 'contain', kernel: 'nearest', background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer()
  return sharp(sprite).png({ palette: true, colours: 16, dither: 0 }).toBuffer()
}

export async function generateSprite(subject: string, size: number, signal: AbortSignal): Promise<Buffer> {
  return pixelate(await render(spriteWorkflow(subject, randomSeed()), 1024, 1024, signal), size)
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 31)

const snap = (n: number) => Math.min(1536, Math.max(512, Math.round(n / 16) * 16))

export async function generateImage(prompt: string, width: number, height: number, signal: AbortSignal): Promise<Buffer> {
  return render(workflow(prompt, snap(width), snap(height), randomSeed()), snap(width), snap(height), signal)
}

async function render(graph: object, width: number, height: number, signal: AbortSignal): Promise<Buffer> {
  const base = config.comfy.url
  const res = await fetch(`${base}/prompt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: graph }),
    signal,
  })
  const queued = (await res.json()) as { prompt_id?: string; error?: { message?: string } }
  if (!queued.prompt_id) throw new Error(`Image generation failed: ${queued.error?.message ?? res.status}`)
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000))
    signal.throwIfAborted()
    const history = (await (await fetch(`${base}/history/${queued.prompt_id}`, { signal })).json()) as Record<
      string,
      { outputs?: Record<string, { images?: { filename: string; subfolder: string; type: string }[] }>; status?: { status_str?: string } }
    >
    const entry = history[queued.prompt_id]
    if (entry?.status?.status_str === 'error') throw new Error('Image generation failed on the image server')
    const image = entry?.outputs?.['10']?.images?.[0]
    if (image) {
      const view = await fetch(`${base}/view?${new URLSearchParams(image)}`, { signal })
      const png = Buffer.from(await view.arrayBuffer())
      await billImage(width, height).catch((err: unknown) => console.warn('[images] billing failed:', (err as Error).message))
      return png
    }
  }
  throw new Error('Image generation timed out: the image service is busy. Do not retry this turn; use the stock photo fallback instead.')
}
