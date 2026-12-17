import type { MapDef } from './types'
export const mirage: MapDef = {
  id: 'de_mirage', name: 'Mirage', posX: -3230, posY: 1713, scale: 5.0,
  lanes: [
    { p: [[880, 560], [880, 330], [700, 250], [420, 230]], w: 50 }, // T apartments to B
    { p: [[860, 620], [640, 520], [520, 520], [470, 420]], w: 56 }, // T spawn to mid
    { p: [[470, 420], [430, 600], [440, 800]], w: 60 }, // mid to CT
    { p: [[860, 640], [800, 760], [680, 800]], w: 56 }, // ramp to A
    { p: [[210, 280], [240, 430], [330, 560], [430, 640]], w: 50 }, // B to connector
    { p: [[330, 450], [560, 400]], w: 36 }, // underpass
  ],
  rooms: [[110, 190, 210, 190], [560, 720, 200, 140], [330, 780, 190, 120], [800, 520, 150, 190]],
  labels: [
    { t: 'B', x: 210, y: 290, big: true }, { t: 'A', x: 660, y: 800, big: true },
    { t: 'Mid', x: 520, y: 500 }, { t: 'Apartments', x: 690, y: 215 }, { t: 'Ramp', x: 800, y: 730 },
    { t: 'CT', x: 420, y: 850 }, { t: 'T', x: 880, y: 580 }, { t: 'Connector', x: 300, y: 600 }, { t: 'Window', x: 470, y: 380 },
  ],
}
