import { Character, type CharacterConfig, type Vector3 } from 'ambit-character'
import boyUrl from '../../../3Dmodels/boy/model.glb?url'

export const shapes = ['roo', 'boy', 'lion', 'cloud', 'mango', 'eagle', 'puff', 'heart', 'cube'] as const
export type Shape = (typeof shapes)[number]
export const glasses = {
  none: 'なし',
  mono: '片メガネ',
  round: '丸メガネ',
  square: 'スクエア',
  slim: 'ウェリントン',
  sun: '丸サングラス',
}
export const extras = { none: 'なし', phones: 'ヘッドホン', bow: '蝶ネクタイ', cap: 'ベレー帽' }
export const finishes = {
  plain: 'スムース',
  grain: 'フェルト',
  fade: 'グラデーション',
  stripe: 'ボーダー',
}
export type Avatar = {
  id: string
  shape: Shape
  name: string
  color: string
  texture: keyof typeof finishes
  eyes: keyof typeof glasses
  extra: keyof typeof extras
  frame: string
  accent: string
  thumb?: string
}
export const palette = [
  '#FC72A0',
  '#DD63D5',
  '#9862FF',
  '#4B7EFF',
  '#11B8FF',
  '#00C9AF',
  '#B6DD22',
  '#FFD039',
  '#FF805F',
  '#FFFFFF',
  '#222027',
  '#955135',
]
const colors = ['#00C9AF', '', '', '#DADFFF', '#FFCF36', '', '#FF7046', '#F164C5', '#438AFF']
const names = ['roo', 'ハル', 'レオ', 'もち', 'ピノ', 'ソラ', 'ポポ', 'ララ', 'アオ']
export const presets: Avatar[] = shapes.map((shape, i) => ({
  id: shape,
  shape,
  name: names[i],
  color: colors[i],
  texture: shape === 'roo' ? 'grain' : 'plain',
  eyes:
    shape === 'roo' || shape === 'mango'
      ? 'round'
      : shape === 'heart'
        ? 'sun'
        : shape === 'puff'
          ? 'mono'
          : 'none',
  extra: shape === 'roo' || shape === 'mango' ? 'bow' : shape === 'cube' ? 'cap' : 'none',
  frame: '#242229',
  accent: shape === 'roo' ? '#FF805F' : '#252432',
}))
export const portrait = (a: Avatar) => a.thumb || '/portraits/' + a.shape + '.webp'

// Coordinates in each head's GLB space. Glasses use half the interocular distance.
type Fit = { eye: Vector3; bow: Vector3; cap: Vector3; phones: Vector3; width: number }
const soft = {
  eye: [0.228, 0.056, 0.87],
  bow: [0, -0.84, 0.58],
  cap: [-0.17, 0.9, 0],
  phones: [0, -0.16, 0.04],
  width: 1.03,
} satisfies Fit
const fits: Record<Shape, Fit> = {
  roo: {
    eye: [0.52, 0.517, 0.65],
    bow: [0, -0.84, 0.55],
    cap: [-0.12, 0.9, -0.1],
    phones: [0, -0.18, 0.05],
    width: 1.11,
  },
  boy: {
    eye: [0.366, -0.356, 1.01],
    bow: [0, -0.91, 0.68],
    cap: [-0.19, 0.94, 0],
    phones: [0, -0.38, 0.22],
    width: 1.07,
  },
  lion: {
    eye: [0.24, -0.1, 0.94],
    bow: [0, -0.78, 0.61],
    cap: [-0.16, 0.85, 0],
    phones: [0, -0.11, 0.05],
    width: 1.03,
  },
  eagle: {
    eye: [0.367, 0.22, 0.93],
    bow: [0, -0.78, 0.66],
    cap: [-0.17, 0.92, 0],
    phones: [0, -0.21, 0.08],
    width: 1.09,
  },
  cloud: soft,
  puff: soft,
  mango: { ...soft, eye: [0.265, 0.025, 0.86], bow: [0, -0.75, 0.49], phones: [0, -0.24, 0] },
  heart: { ...soft, eye: [0.24, 0.12, 0.81], bow: [0, -0.72, 0.52], phones: [0, 0.06, 0.05] },
  cube: { ...soft, eye: [0.282, 0.063, 0.96], width: 0.96 },
}
const files = new Map<string, Promise<ArrayBuffer>>()
function asset(path: string) {
  if (!files.has(path))
    files.set(
      path,
      fetch(path)
        .then((r) => {
          if (!r.ok) throw Error(path)
          return r.arrayBuffer()
        })
        .catch((e) => {
          files.delete(path)
          throw e
        }),
    )
  return files.get(path)!
}

function linear(hex: string) {
  return hex
    .slice(1)
    .match(/../g)!
    .map((s) => {
      const x = parseInt(s, 16) / 255
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
}

// The bundled models have packed FLOAT VEC3 positions. Preserve all morph,
// index and animation buffers, adding RGB vertex colors for the finish.
function paint(raw: ArrayBuffer, a: Avatar) {
  if (!a.color && a.texture === 'plain') return raw
  const size = new DataView(raw).getUint32(12, true)
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 20, size)))
  const chunks = [new Uint8Array(raw, 28 + size)]
  let length = chunks[0].length
  function values(index: number) {
    const acc = doc.accessors[index],
      view = doc.bufferViews[acc.bufferView]
    return new Float32Array(
      raw,
      28 + size + (view.byteOffset || 0) + (acc.byteOffset || 0),
      acc.count * 3,
    )
  }
  for (const mesh of doc.meshes) {
    if (!['Body', 'hair', 'mane', 'ruff', 'fringe', 'umber', 'mantle'].includes(mesh.name)) continue
    const p = mesh.primitives[0],
      attr = p.attributes,
      mat = doc.materials[p.material].pbrMetallicRoughness
    const tone = mesh.name === 'umber' ? 0.46 : mesh.name === 'mane' ? 0.76 : 1
    if (a.color) mat.baseColorFactor = [...linear(a.color).map((v) => v * tone), 1]
    if (a.texture === 'plain') continue
    const v = values(attr.POSITION),
      old = attr.COLOR_0 === undefined ? null : values(attr.COLOR_0)
    const rgb = new Float32Array(v.length)
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i],
        y = v[i + 1],
        z = v[i + 2]
      const grain = Math.sin(x * 456 + y * 891 + z * 53) * 325.18
      const strength =
        a.texture === 'grain'
          ? 0.68 + 0.32 * (grain - Math.floor(grain))
          : a.texture === 'fade'
            ? Math.min(1, Math.max(0.2, 0.62 + 0.4 * y))
            : Math.sin(17 * y + 1.8 * x) > 0.1
              ? 1
              : 0.48
      for (let j = 0; j < 3; j++)
        rgb[i + j] = (old?.[i + j] ?? 1) * (j === 2 && a.texture === 'fade' ? 1 : strength)
    }
    attr.COLOR_0 = doc.accessors.length
    doc.accessors.push({
      componentType: 5126,
      count: v.length / 3,
      type: 'VEC3',
      bufferView: doc.bufferViews.length,
    })
    doc.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: rgb.byteLength, target: 34962 })
    chunks.push(new Uint8Array(rgb.buffer))
    length += rgb.byteLength
  }
  doc.buffers[0].byteLength = length
  const header = new TextEncoder().encode(JSON.stringify(doc)),
    n = (header.length + 3) & ~3
  const data = new Uint8Array(n + 28 + length)
  new Uint32Array(data.buffer, 0, 5).set([0x46546c67, 2, data.length, n, 0x4e4f534a])
  data.fill(32, 20, 20 + n)
  data.set(header, 20)
  new Uint32Array(data.buffer, 20 + n, 2).set([length, 0x004e4942])
  let cursor = 28 + n
  for (const chunk of chunks) {
    data.set(chunk, cursor)
    cursor += chunk.length
  }
  return data.buffer
}

export async function dress(canvas: HTMLCanvasElement, a: Avatar) {
  const raw = await asset(a.shape === 'boy' ? boyUrl : '/shapes/' + a.shape + '.glb')
  const sculpted = ['boy', 'lion', 'eagle'].includes(a.shape)
  const blink = (side: string) =>
    (sculpted ? ['Eye', 'Glint'] : a.shape === 'roo' ? ['Eye', 'White', 'Light'] : ['Eye', 'Light']).map(
      (name) => ({ node: name + '.' + side, target: 'Blink' }),
    )
  const f = fits[a.shape]
  const config: CharacterConfig = {
    version: 4,
    expressions: { blinkLeft: blink('L'), blinkRight: blink('R') },
    anchors: {
      eyes: { position: [0, f.eye[1], f.eye[2]] },
      bow: { position: f.bow },
      cap: { position: f.cap },
      phones: { position: f.phones },
    },
  }
  const c = await Character.create({ canvas, model: paint(raw, a), config, fps: 30, autoPlay: false })
  try {
    async function attach(id: string, anchor: string, color: string, scale: Vector3) {
      await c.accessories.equip(anchor, {
        model: await asset('/wear/' + id + '.glb'),
        anchor,
        transform: { scale },
        materials: { Tint: { color } },
        transition: 'instant',
      })
    }
    const r = f.eye[0],
      h = a.shape === 'roo' ? 0.74 : 1
    if (a.eyes !== 'none') await attach(a.eyes, 'eyes', a.frame, [r, r * h, r])
    if (a.extra !== 'none')
      await attach(
        a.extra,
        a.extra,
        a.accent,
        a.extra === 'phones'
          ? [f.width, (1.07 - f.phones[1]) / 1.3, 1]
          : a.extra === 'cap'
            ? [0.87, 0.88, 0.9]
            : [0.57, 0.57, 0.57],
      )
    return c
  } catch (e) {
    c.destroy()
    throw e
  }
}
