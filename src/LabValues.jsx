import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { labPages, labValuesSource } from './lib/labValues'

export default function LabValues({ className }) {
  const id = useId()
  const dialog = useRef(null)
  const table = useRef(null)
  const [page, setPage] = useState(0)

  return <>
    <button type="button" className={className} aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>
      Lab Values
    </button>
    {createPortal(<dialog ref={dialog} className="lab-dialog" aria-labelledby={id}>
      <header>
        <h2 id={id}>USMLE Laboratory Values</h2>
        <form method="dialog"><button type="submit">Close</button></form>
      </header>
      <nav aria-label="Lab value pages">
        {labPages.map(({ title }, index) => <button key={title} type="button" aria-current={page === index ? 'page' : undefined}
          onClick={() => { setPage(index); table.current.scrollTop = 0 }}>{title}</button>)}
      </nav>
      <div className="lab-table" ref={table} role="region" aria-label={labPages[page].title} tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Test</th><th scope="col">Reference range</th><th scope="col">SI range</th></tr></thead>
          {labPages[page].groups.map(([group, rows]) => <tbody key={group}>
            <tr><th scope="rowgroup" colSpan={3}>{group}</th></tr>
            {rows.map(([name, range, si]) => <tr key={name}>
              <th scope="row">{name}</th><td>{range}</td><td>{si ?? '—'}</td>
            </tr>)}
          </tbody>)}
        </table>
      </div>
      <footer><a href={labValuesSource} target="_blank" rel="noopener noreferrer">Source: USMLE Step 1 booklet, pages 7–9</a></footer>
    </dialog>, document.body)}
  </>
}
