const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_UPLOAD_IMAGE_BYTES = 6 * 1024 * 1024
const MAX_IMAGE_EDGE = 1280

export function getFileContentType(file: File): string {
  if (file.type) return file.type
  const extension = file.name.split('.').pop()?.toLowerCase()
  return ({
    csv: 'text/csv',
    txt: 'text/plain',
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    avif: 'image/avif',
  } as Record<string, string>)[extension ?? ''] ?? 'application/octet-stream'
}

function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file)
      .then((bitmap) => ({
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      }))
      .catch(() => loadImageElement(file))
  }

  return loadImageElement(file)
}

function loadImageElement(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => resolve({
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    })
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('This image could not be opened. Try a JPEG or PNG photo.'))
    }
    image.src = url
  })
}

export async function compressImageFile(file: File): Promise<File> {
  if (!getFileContentType(file).startsWith('image/')) {
    throw new Error('Choose an image file for photo intake.')
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error('This photo is larger than 20 MB. Choose a smaller image and try again.')
  }

  let image: Awaited<ReturnType<typeof loadImage>>
  try {
    image = await loadImage(file)
  } catch {
    throw new Error('This photo format could not be opened on this device. Choose a JPEG or PNG image.')
  }

  try {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Photo processing is unavailable in this browser.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image.source, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => result ? resolve(result) : reject(new Error('Could not prepare this photo for upload.')),
        'image/jpeg',
        0.8,
      )
    })
    if (blob.size > MAX_UPLOAD_IMAGE_BYTES) {
      throw new Error('This photo is still too large after compression. Choose a smaller image and try again.')
    }
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    })
  } finally {
    image.release()
  }
}
