import { useState } from 'react'

const operations = {
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  divide: (a, b) => a / b,
}

export default function ExamCalculator() {
  const [result, setResult] = useState('')
  return <form className="exam-calculator" onSubmit={event => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const value = operations[fields.get('operator')](Number(fields.get('first')), Number(fields.get('second')))
    setResult(Number.isFinite(value) ? String(Number(value.toPrecision(12))) : 'Undefined')
  }}>
    <label>First number<input name="first" type="number" step="any" required /></label>
    <label>Operation<select name="operator" aria-label="Operation">
      <option value="add">+</option><option value="subtract">−</option><option value="multiply">×</option><option value="divide">÷</option>
    </select></label>
    <label>Second number<input name="second" type="number" step="any" required /></label>
    <button type="submit">Calculate</button>
    <output aria-label="Calculator result">{result}</output>
  </form>
}
