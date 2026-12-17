import type { MapDef } from './types'
export const nuke: MapDef = {
  id: 'de_nuke', name: 'Nuke', posX: -3453, posY: 2887, scale: 7.0,
  lanes: [
    { p: [[120, 560], [300, 560], [520, 540]], w: 70 }, // T spawn to outside
    { p: [[520, 540], [640, 400], [700, 280]], w: 60 }, // outside to A (ramp / hut)
    { p: [[520, 560], [650, 700], [700, 780]], w: 60 }, // outside to B (secret)
    { p: [[700, 280], [880, 280]], w: 56 },
    { p: [[700, 780], [880, 780]], w: 56 },
    { p: [[520, 540], [520, 330], [400, 250]], w: 50 }, // silo side
  ],
  rooms: [[60, 480, 150, 160], [660, 140, 270, 280], [660, 640, 270, 280], [380, 420, 220, 250], [320, 160, 160, 130]],
  labels: [
    { t: 'A', x: 800, y: 280, big: true }, { t: 'B', x: 800, y: 780, big: true },
    { t: 'T', x: 130, y: 560 }, { t: 'CT', x: 880, y: 540 }, { t: 'Outside', x: 480, y: 560 },
    { t: 'Silo', x: 360, y: 230 }, { t: 'Ramp', x: 640, y: 420 }, { t: 'Secret', x: 650, y: 720 },
  ],
}
