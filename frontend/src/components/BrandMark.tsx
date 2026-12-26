import logoUrl from '../assets/safiops_logo.svg'

export function BrandMark({ className }: { className: string }) {
  return <img alt="" aria-hidden="true" className={className} src={logoUrl} />
}
