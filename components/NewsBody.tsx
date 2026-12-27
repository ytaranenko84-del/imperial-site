/**
 * Текст матеріалу зі звичайного тексту в адмінці: порожній рядок — новий абзац,
 * рядок із «•» — пункт списку, рядок із «## » — підзаголовок,
 * рядки з «|» — таблиця (перший рядок — заголовок; у клітинках ~~було~~ — закреслено, **так** — жирним).
 * Ніякої HTML-розмітки в базі, тож нема чого й екранувати: React сам виводить текст як текст.
 */
function cell(text: string): React.ReactNode {
  const m = text.match(/^~~(.*)~~$/)
  if (m) return <s>{m[1]}</s>
  const b = text.match(/^\*\*(.*)\*\*$/)
  if (b) return <b>{b[1]}</b>
  return text
}

export default function NewsBody({ body }: { body: string }) {
  const blocks: React.ReactNode[] = []
  let list: string[] = []
  let rows: string[][] = []

  const flush = (key: string) => {
    if (list.length) {
      blocks.push(<ul key={key}>{list.map((li, i) => <li key={i}>{li}</li>)}</ul>)
      list = []
    }
    if (rows.length) {
      const [head, ...rest] = rows
      blocks.push(
        <div className="ntable" key={`t-${key}`}>
          <table>
            <thead><tr>{head.map((c, i) => <th key={i}>{cell(c)}</th>)}</tr></thead>
            <tbody>{rest.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{cell(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      rows = []
    }
  }

  body.split('\n').map((l) => l.trim()).forEach((line, i) => {
    if (!line) { flush(`b-${i}`); return }
    if (line.startsWith('|')) {
      if (list.length) flush(`b-${i}`) // список перед таблицею (рядків таблиці тут ще немає)
      rows.push(line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()))
      return
    }
    if (rows.length) flush(`b-${i}`)
    if (line.startsWith('•')) { list.push(line.replace(/^•\s*/, '')); return }
    if (line.startsWith('## ')) { flush(`b-${i}`); blocks.push(<h2 key={`h-${i}`}>{line.slice(3)}</h2>); return }
    flush(`b-${i}`)
    blocks.push(<p key={`p-${i}`}>{line}</p>)
  })
  flush('end')

  return <div className="ntext">{blocks}</div>
}
