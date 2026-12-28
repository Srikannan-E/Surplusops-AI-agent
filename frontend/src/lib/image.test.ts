import { afterEach, describe, expect, it, vi } from 'vitest'
import { compressImageFile, getFileContentType } from './image'

describe('photo upload preparation', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('resizes a large photo and converts it to a compressed JPEG', async () => {
    const close = vi.fn()
    const drawImage = vi.fn()
    const context = {
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage,
    } as unknown as CanvasRenderingContext2D
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({
      width: 3000,
      height: 1500,
      close,
    }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['compressed'], { type: 'image/jpeg' }))
    })

    const compressed = await compressImageFile(new File(['image'], 'surplus.png', { type: 'image/png' }))

    expect(compressed.type).toBe('image/jpeg')
    expect(compressed.name).toBe('surplus.jpg')
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1280, 640)
    expect(close).toHaveBeenCalledOnce()
  })

  it('rejects non-image files before attempting browser decoding', async () => {
    await expect(compressImageFile(new File(['text'], 'menu.txt', { type: 'text/plain' })))
      .rejects.toThrow('Choose an image file')
  })

  it('recognizes image types from filenames when the browser omits the MIME type', () => {
    expect(getFileContentType(new File(['image'], 'surplus.HEIC', { type: '' }))).toBe('image/heic')
    expect(getFileContentType(new File(['image'], 'surplus.png', { type: 'image/png' }))).toBe('image/png')
  })
})
