/** Fotos vor dem Hochladen verkleinern (längste Seite 1600 px, JPEG 85 %) wie in der Desktop-App */
export function shrinkPhoto(file: File, max = 1600): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * k)
      c.height = Math.round(img.height * k)
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(img.src)
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Foto konnte nicht verkleinert werden'))), 'image/jpeg', 0.85)
    }
    img.onerror = () => reject(new Error('Das ist kein Bild, das der Browser lesen kann'))
    img.src = URL.createObjectURL(file)
  })
}
