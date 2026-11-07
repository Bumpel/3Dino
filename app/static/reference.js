// Real-world numbers used by the plate planner and the size comparison.
// ok: true means confirmed by a published source in November 2026. ok: false means from memory or conflicting sources.
export const PRINTERS = [
  { id: 'jupiter2', group: 'Elegoo', name: 'Jupiter 2', x: 302.4, y: 161.98, z: 300, ok: true },
  { id: 'jupiter', group: 'Elegoo', name: 'Jupiter', x: 277, y: 156, z: 300, ok: true },
  { id: 's4u16', group: 'Elegoo', name: 'Saturn 4 Ultra 16K', x: 211.68, y: 118.37, z: 220, ok: true },
  { id: 's4u', group: 'Elegoo', name: 'Saturn 4 Ultra 12K', x: 218.88, y: 122.88, z: 220, ok: true },
  { id: 's4', group: 'Elegoo', name: 'Saturn 4', x: 218.88, y: 122.88, z: 220, ok: false },
  { id: 's3u', group: 'Elegoo', name: 'Saturn 3 Ultra', x: 218.88, y: 122.88, z: 260, ok: false },
  { id: 's3', group: 'Elegoo', name: 'Saturn 3', x: 218.88, y: 122.88, z: 250, ok: false },
  { id: 's2', group: 'Elegoo', name: 'Saturn 2', x: 218.88, y: 123.12, z: 250, ok: false },
  { id: 's1', group: 'Elegoo', name: 'Saturn', x: 192, y: 120, z: 200, ok: true },
  { id: 'm5u', group: 'Elegoo', name: 'Mars 5 Ultra', x: 153.36, y: 77.76, z: 165, ok: true },
  { id: 'm5', group: 'Elegoo', name: 'Mars 5', x: 143.43, y: 89.6, z: 150, ok: true },
  { id: 'm4u', group: 'Elegoo', name: 'Mars 4 Ultra', x: 153.36, y: 77.76, z: 165, ok: false },
  { id: 'm4', group: 'Elegoo', name: 'Mars 4', x: 153.36, y: 77.76, z: 175, ok: false },
  { id: 'm3', group: 'Elegoo', name: 'Mars 3', x: 143, y: 89, z: 175, ok: false },
  { id: 'mono7', group: 'Other brands', name: 'Anycubic Photon Mono M7 Pro', x: 223.6, y: 126, z: 230, ok: false },
  { id: 'mono5s', group: 'Other brands', name: 'Anycubic Photon Mono M5s', x: 218, y: 123, z: 200, ok: false },
  { id: 'sonic', group: 'Other brands', name: 'Phrozen Sonic Mini 8K S', x: 165, y: 72, z: 170, ok: false },
];

// Height is from the table to the top of the model, base included. Where it says "measured from real kits", it is the median of
// real figures in tabletop-scale kits. Heroic minis vary, and raised weapons and crests add height.
export const MINIS = [
  { id: 'guard', name: 'Cadian Guardsman', h: 34, base: '25', w: 25, how: 'rough estimate', kind: 'figure' },
  { id: 'ork', name: 'Ork Boy', h: 40, base: '32', w: 32, how: 'rough estimate', kind: 'figure' },
  { id: 'marine', name: 'Space Marine', h: 43, base: '32', w: 32, how: 'measured from real kits, 17 figures', kind: 'figure', main: true },
  { id: 'plague', name: 'Plague Marine', h: 41, base: '32', w: 32, how: 'measured from real kits, 22 figures', kind: 'figure' },
  { id: 'rubric', name: 'Rubric Marine', h: 49, base: '32', w: 32, how: 'measured from real kits, 14 figures', kind: 'figure' },
  { id: 'termie', name: 'Terminator', h: 54, base: '40', w: 40, how: 'measured from real kits, 19 figures', kind: 'figure', main: true },
  { id: 'custodes', name: 'Custodian Guard', h: 54, base: '40', w: 40, how: 'measured from real kits, 7 figures', kind: 'figure' },
  { id: 'helbrute', name: 'Helbrute', h: 61, base: '60', w: 60, how: 'measured from real kits, 2 figures', kind: 'walker' },
  { id: 'dread', name: 'Dreadnought', h: 77, base: '60', w: 60, how: 'measured from real kits, 11 figures', kind: 'walker' },
  { id: 'redemptor', name: 'Redemptor Dreadnought', h: 95, base: '90', w: 90, how: 'rough estimate', kind: 'walker' },
  { id: 'primarch', name: 'Primarch', h: 95, base: '', w: 60, how: 'measured from real kits, 2 figures', kind: 'figure' },
  { id: 'armiger', name: 'Armiger Knight', h: 115, base: '100', w: 100, how: 'rough estimate', kind: 'walker' },
  { id: 'knight', name: 'Imperial Knight', h: 170, base: '170 x 105', w: 170, how: 'rough estimate', kind: 'walker' },
  { id: 'rhino', name: 'Rhino', h: 50, w: 120, base: 'no base', how: 'hobbyist measurement', kind: 'vehicle' },
  { id: 'raider', name: 'Land Raider', h: 80, w: 165, base: 'no base', how: 'rough estimate', kind: 'vehicle' },
];

export const FIGURE_PARTS = ['Full model', 'Torso'];

/** The reference closest in size to a whole model, for lines like "about 1.3x a Terminator". */
export function nearest(m) {
  const size = m.dz != null ? Math.max(m.dx, m.dy, m.dz) * (m.scale_factor || 1) : null;
  if (!size) return null;
  const pool = MINIS.filter(r => r.kind !== 'vehicle');
  const best = pool.reduce((a, r) => Math.abs(Math.log(size / r.h)) < Math.abs(Math.log(size / a.h)) ? r : a, pool[0]);
  return { ref: best, ratio: size / best.h, size };
}
