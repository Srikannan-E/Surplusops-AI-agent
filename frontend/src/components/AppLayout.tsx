import type { ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { getHealth } from '../lib/api'
import { BrandMark } from './BrandMark'
import '../App.css'

const personaItems = [
  { value: '/chef', label: 'Chef' },
  { value: '/recipient', label: 'Food bank or charity' },
  { value: '/driver', label: 'Driver' },
  { value: '/organiser', label: 'Organiser' },
  { value: '/audit', label: 'Hotel manager' },
]

const navGroups = [
  {
    label: 'Extra-food plan',
    links: [
      { to: '/chef', label: 'Enter food details', icon: '01' },
      { to: '/command', label: 'Plan dashboard', icon: '02' },
      { to: '/recipient', label: 'Food bank or charity', icon: '03' },
      { to: '/driver', label: 'Pickup and delivery', icon: '04' },
      { to: '/organiser', label: 'Manager review', icon: '05' },
    ],
  },
  {
    label: 'Records',
    links: [
      { to: '/compost', label: 'Organic-waste pickup', icon: '06' },
      { to: '/audit', label: 'Activity record', icon: '07' },
      { to: '/requests', label: 'Service request list', icon: '08' },
    ],
  },
  {
    label: 'Demo service pages',
    links: [
      { to: '/services/uae-food-bank', label: 'Food Bank', icon: 'A1' },
      { to: '/services/collecteroo', label: 'Collection service', icon: 'A2' },
      { to: '/services/reloop', label: 'Organic-waste service', icon: 'A3' },
      { to: '/services/registered-charity', label: 'Registered charity', icon: 'A4' },
    ],
  },
]

export function AppLayout({ children }: { children: ReactNode }) {
  const [apiStatus, setApiStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const navigate = useNavigate()
  const location = useLocation()
  const activePersona = personaItems.find((item) => location.pathname.startsWith(item.value))?.value ?? '/chef'

  useEffect(() => {
    let active = true
    const check = () => {
      getHealth()
        .then(() => active && setApiStatus('online'))
        .catch(() => active && setApiStatus('offline'))
    }
    check()
    const timer = window.setInterval(check, 15000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <BrandMark className="brand-mark" />
          <span>
            SafiOps
            <small>Dubai Food Recovery</small>
          </span>
        </div>
        <div className="topbar-right">
          <span className="connection">
            {apiStatus === 'checking' ? 'Checking connection' : apiStatus === 'online' ? 'Demo service online' : 'Service offline'}
          </span>
          <label className="persona-switcher">
            <span>Viewing as</span>
            <select
              aria-label="Switch demo persona"
              onChange={(event) => navigate(event.target.value)}
              value={activePersona}
            >
              {personaItems.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <span className="demo-label">Demo environment</span>
        </div>
      </header>
      <div className="layout">
        <aside className="sidebar">
          <nav aria-label="Main navigation">
            {navGroups.map((group) => (
              <div className="nav-group" key={group.label}>
                <div className="nav-label">{group.label}</div>
                {group.links.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                  >
                    <span className="nav-icon">{item.icon}</span>
                    {item.label}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-note">
            <strong>Demo only</strong>
            These pages do not contact government services, charities, drivers, or waste services.
          </div>
        </aside>
        <main className="main">{children}</main>
      </div>
    </div>
  )
}
