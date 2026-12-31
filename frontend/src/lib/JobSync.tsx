import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import {
  createDemoJob, getJob, getLinkedJobId, getSessionDemoJobId,
  portalCapabilitiesUpdatedEvent, portalCapabilityStorageKey, sendJobCommand, setSessionDemoJobId,
} from './api'
import type { DemoJob, JobCommandType } from '../types'
import { JobSyncContext } from './JobSyncContext'

function isUnavailablePrivateJob(cause: unknown): boolean {
  return cause instanceof Error && (
    cause.message === 'Demo job not found.'
    || cause.message.includes('This portal tab is not linked to the active rescue.')
  )
}

export function JobSyncProvider({ children }: { children: ReactNode }) {
  const location = useLocation()
  const linkedBatchIdFromUrl = getLinkedJobId(location.search)
  const [resetLink, setResetLink] = useState<string | null>(null)
  const linkedBatchId = resetLink === linkedBatchIdFromUrl ? null : linkedBatchIdFromUrl
  const [job, setJob] = useState<DemoJob | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reconnecting, setReconnecting] = useState(false)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const jobRef = useRef<DemoJob | null>(null)

  const updateJob = useCallback((value: DemoJob) => {
    const current = jobRef.current
    if (
      current?.batch_id === value.batch_id
      && Date.parse(value.server_time) < Date.parse(current.server_time)
    ) return
    jobRef.current = value
    setJob(value)
    if (!linkedBatchId) setSessionDemoJobId(value.batch_id)
  }, [linkedBatchId])

  const refresh = useCallback(async () => {
    try {
      const currentJob = jobRef.current
      const linkedId = linkedBatchId ?? getSessionDemoJobId()
      let current: DemoJob
      if (linkedBatchId) {
        current = await getJob(linkedBatchId)
      } else if (currentJob) {
        current = await getJob(currentJob.batch_id)
      } else if (linkedId) {
        try {
          current = await getJob(linkedId)
        } catch (cause) {
          if (!isUnavailablePrivateJob(cause)) throw cause
          current = await createDemoJob()
        }
      } else {
        current = await createDemoJob()
      }
      updateJob(current)
      setError('')
      setLoading(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the demo job.')
      setReconnecting(true)
      setLoading(false)
    }
  }, [linkedBatchId, updateJob])

  useEffect(() => {
    let active = true
    let pollTimer = 0
    const load = async () => {
      try {
        const sessionJobId = getSessionDemoJobId()
        let current: DemoJob
        if (linkedBatchId) {
          current = await getJob(linkedBatchId)
        } else if (sessionJobId) {
          try {
            current = await getJob(sessionJobId)
          } catch (cause) {
            if (!isUnavailablePrivateJob(cause)) throw cause
            current = await createDemoJob()
          }
        } else {
          current = await createDemoJob()
        }
        if (!active) return
        updateJob(current)
        setError('')
        setLoading(false)
        setReconnecting(false)
      } catch (cause) {
        if (!active) return
        setError(cause instanceof Error ? cause.message : 'Could not load the demo job.')
        setLoading(false)
        setReconnecting(true)
        pollTimer = window.setTimeout(load, 1500)
      }
    }
    void load()
    return () => {
      active = false
      window.clearTimeout(pollTimer)
    }
  }, [linkedBatchId, updateJob])

  const batchId = job?.batch_id
  useEffect(() => {
    if (!batchId) return
    let active = true
    const poll = () => {
      getJob(batchId)
        .then((current) => {
          if (active) {
            updateJob(current)
            setError('')
            setReconnecting(false)
          }
        })
        .catch((cause: unknown) => {
          if (active) {
            setError(cause instanceof Error ? cause.message : 'Job sync is unavailable.')
            setReconnecting(true)
          }
        })
    }
    const pollTimer = window.setInterval(poll, 3000)
    return () => {
      active = false
      window.clearInterval(pollTimer)
    }
  }, [batchId, updateJob])

  const command = useCallback(async (type: JobCommandType, actor: string, payload: Record<string, unknown> = {}) => {
    const currentJob = jobRef.current
    if (!currentJob || pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    try {
      const updated = await sendJobCommand(currentJob.batch_id, type, actor, payload)
      if (updated.portal_capabilities) {
        localStorage.setItem(portalCapabilityStorageKey(currentJob.batch_id), JSON.stringify(updated.portal_capabilities))
        window.dispatchEvent(new Event(portalCapabilitiesUpdatedEvent))
      }
      const jobSnapshot = { ...updated }
      delete jobSnapshot.portal_capabilities
      if (jobSnapshot.owner_capability) {
        sessionStorage.setItem(`surplusops.owner-capability.${jobSnapshot.batch_id}`, jobSnapshot.owner_capability)
        delete jobSnapshot.owner_capability
      }
      if (type === 'JOB_RESET') {
        setSessionDemoJobId(jobSnapshot.batch_id)
        if (linkedBatchIdFromUrl) setResetLink(linkedBatchIdFromUrl)
      }
      updateJob(jobSnapshot)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The command was rejected.')
      throw cause
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }, [linkedBatchIdFromUrl, updateJob])

  const value = useMemo(
    () => ({ job, loading, error, reconnecting, pending, command, refresh }),
    [job, loading, error, reconnecting, pending, command, refresh],
  )
  return <JobSyncContext.Provider value={value}>{children}</JobSyncContext.Provider>
}
