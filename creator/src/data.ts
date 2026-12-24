import { listParts, type PartInfo } from 'ambit-character'

export interface Accessory {
  id: string
  name: string
  slot: string
  url: string
}

export interface Data {
  parts: PartInfo[]
  accessories: Accessory[]
}

const NAMES: Record<string, string> = { hat: '帽子', headphones: 'ヘッドホン', glasses: 'メガネ', sunglasses: 'サングラス' }

async function json(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.json()
}

export async function loadData(catalog: string): Promise<Data> {
  const [parts, { accessories = [] }] = await Promise.all([listParts(catalog), json(catalog)])
  const list = await Promise.all(
    (accessories as string[]).map(async (path) => {
      const url = new URL(path, catalog).href
      const { id, name, slot } = await json(url)
      return { id, slot, url, name: NAMES[id] ?? name ?? id }
    }),
  )
  return { parts, accessories: list.filter((a) => a.slot) }
}
