import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentMessage } from './AgentMessage'

afterEach(cleanup)

describe('AgentMessage', () => {
  it('renders headings, source links, and cleaned prose without injecting markup', () => {
    render(<AgentMessage text={'### Evidence\n- [G01] Dubai DET report: https://example.com/report.pdf\nThe evidence is context; it does not establish demand.'} />)

    expect(screen.getByRole('heading', { name: 'Evidence' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open source ↗' }).getAttribute('href'))
      .toBe('https://example.com/report.pdf')
    expect(screen.getByText('The evidence is context. It does not establish demand.')).toBeTruthy()
  })
})
