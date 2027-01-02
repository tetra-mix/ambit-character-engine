import { linkTo } from './pages'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** `code` and [links](url), as in the pages. */
export const inline = (text: string) => escape(text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')

/** A type as code, with a link on each name that the reference tells about. */
export const typed = (type: string) => `<code>${escape(type).replace(/\b[A-Z]\w+\b/g, name => {
  const link = linkTo(name)
  return link ? `<a href="${link}">${name}</a>` : name
})}</code>`

/** Every name needs its text, and no text may be left over. */
export function complete(what: string, names: string[], about: Record<string, unknown>) {
  const missing = names.filter(name => !(name in about))
  const extra = Object.keys(about).filter(name => !names.includes(name))
  if (missing.length || extra.length) throw new Error(`${what}: nothing is said about [${missing}], and there is no [${extra}]`)
}
