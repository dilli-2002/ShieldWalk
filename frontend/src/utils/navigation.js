export function truncateInstruction(text, limit = 50) {
  if (!text) return ''
  if (text.length <= limit) return text
  return text.slice(0, limit).trimEnd() + '…'
}
