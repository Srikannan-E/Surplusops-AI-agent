import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { vi, beforeEach, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import type { DemoJob } from '../types'
import { JobSyncProvider } from './JobSync'
import { useJobSync } from './useJobSync'
import { getJob, sendJobCommand } from './api'

vi.mock('./api', async (importOriginal) => ({
  ...await importOriginal<typeof import('./api')>(),
  getJob: vi.fn(),
  sendJobCommand: vi.fn(),
}))

function ResetButton() {
  const { job, command, refresh } = useJobSync()
  return <>
    <button disabled={!job} onClick={() => void command('JOB_RESET', 'organiser')} type="button">Reset</button>
    <button onClick={() => void refresh()} type="button">Refresh</button>
  </>
}

describe('JobSyncProvider reset session tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
  })

  it('tracks the replacement plan when resetting from a linked job URL', async () => {
    const oldJob = {
      batch_id: 'JOB-OLD',
      status: 'OFFERING',
      server_time: new Date().toISOString(),
    } as DemoJob
    const newJob = {
      batch_id: 'JOB-NEW',
      status: 'DRAFT',
      server_time: new Date().toISOString(),
      owner_capability: 'owner-new',
    } as DemoJob & { owner_capability: string }
    vi.mocked(getJob).mockImplementation(async (batchId) => batchId === oldJob.batch_id ? oldJob : newJob)
    vi.mocked(sendJobCommand).mockResolvedValue(newJob)

    render(
      <MemoryRouter initialEntries={['/intake?job=JOB-OLD']}>
        <JobSyncProvider><ResetButton /></JobSyncProvider>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }))

    await waitFor(() => {
      expect(sessionStorage.getItem('surplusops.session-job-id')).toBe('JOB-NEW')
    })
    expect(sessionStorage.getItem('surplusops.owner-capability.JOB-NEW')).toBe('owner-new')
    await waitFor(() => expect(getJob).toHaveBeenCalledWith('JOB-NEW'))

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(getJob).toHaveBeenLastCalledWith('JOB-NEW'))
  })
})
