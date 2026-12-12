/** Sammelt Ecken und berechnet daraus Ausmaße und Volumen eines Dreiecksnetzes. */
export class MeshAccumulator {
  triangles = 0
  private min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
  private max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
  private signedVolume = 0

  /** Ein Dreieck aus 9 Zahlen (x0,y0,z0, x1,y1,z1, x2,y2,z2) */
  add(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
  ): void {
    this.triangles++
    const coords = [ax, ay, az, bx, by, bz, cx, cy, cz]
    if (!coords.every(Number.isFinite)) return
    this.point(ax, ay, az)
    this.point(bx, by, bz)
    this.point(cx, cy, cz)
    // Divergenzsatz: Summe der vorzeichenbehafteten Tetraeder-Volumen zum Ursprung = a · (b × c) / 6
    this.signedVolume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6
  }

  point(x: number, y: number, z: number): void {
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return
    const p = [x, y, z]
    for (let i = 0; i < 3; i++) {
      const v = p[i] as number
      if (v < (this.min[i] as number)) this.min[i] = v
      if (v > (this.max[i] as number)) this.max[i] = v
    }
  }

  get hasPoints(): boolean {
    return Number.isFinite(this.min[0])
  }

  size(): { x: number; y: number; z: number } {
    const r = (i: number) => Math.round(((this.max[i] as number) - (this.min[i] as number)) * 100) / 100
    return { x: r(0), y: r(1), z: r(2) }
  }

  /** Volumen in mm³. Stimmt nur für geschlossene Netze; bei offenen ist es eine Schätzung. */
  volume(): number | null {
    const v = Math.round(Math.abs(this.signedVolume) * 10) / 10
    return v > 0 ? v : null
  }
}

export interface MeshAnalysis {
  triangles: number
  size: { x: number; y: number; z: number }
  volumeMm3: number | null
}

export class MeshError extends Error {}
