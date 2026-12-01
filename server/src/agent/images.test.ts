import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { pixelate } from './images.ts'

const cutout = (width: number, height: number) =>
  sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } })
    .composite([{ input: { create: { width, height, channels: 4, background: { r: 120, g: 70, b: 30, alpha: 1 } } }, left: 300, top: 200 }])
    .png()
    .toBuffer()

test('a sprite fills its size and stays transparent around the subject', async () => {
  for (const size of [32, 64, 128]) {
    const { data, info } = await sharp(await pixelate(await cutout(400, 200), size)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.deepEqual([info.width, info.height], [size, size])
    const alpha = (x: number, y: number) => data[(y * size + x) * 4 + 3]
    assert.equal(alpha(0, 0), 0)
    assert.equal(alpha(0, size / 2), 255)
    assert.equal(alpha(size - 1, size / 2), 255)
    const alphas = new Set(Array.from({ length: size * size }, (_, i) => data[i * 4 + 3]))
    assert.deepEqual([...alphas].sort(), [0, 255])
  }
})

test('a sprite has at most 16 colours', async () => {
  const pixels = Buffer.alloc(256 * 256 * 4)
  for (let i = 0; i < 256 * 256; i++) pixels.set([i % 256, Math.floor(i / 256), 128, 255], i * 4)
  const gradient = await sharp(pixels, { raw: { width: 256, height: 256, channels: 4 } }).png().toBuffer()
  const data = await sharp(await pixelate(gradient, 64)).ensureAlpha().raw().toBuffer()
  const colours = new Set(Array.from({ length: 64 * 64 }, (_, i) => data.readUInt32BE(i * 4)))
  assert.ok(colours.size <= 16, `${colours.size} colours`)
})
