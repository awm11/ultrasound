export type SimulationPage = 'industrial' | 'bat' | 'scan'

export function PageSwitcher({
  active,
  onIndustrialTesting,
  onBatEcholocation,
  onPrenatalScan,
}: {
  active: SimulationPage
  onIndustrialTesting?: () => void
  onBatEcholocation?: () => void
  onPrenatalScan?: () => void
}) {
  const pages: { id: SimulationPage; label: string; onClick?: () => void }[] = [
    { id: 'industrial', label: 'Industrial testing', onClick: onIndustrialTesting },
    { id: 'bat', label: 'Bat echolocation', onClick: onBatEcholocation },
    { id: 'scan', label: 'Prenatal scan', onClick: onPrenatalScan },
  ]
  return (
    <nav className="page-switcher" aria-label="Simulation pages">
      {pages.map((page) => (
        <button
          key={page.id}
          type="button"
          className={active === page.id ? 'active' : ''}
          onClick={page.onClick}
          disabled={active === page.id}
          aria-current={active === page.id ? 'page' : undefined}
        >
          {page.label}
        </button>
      ))}
    </nav>
  )
}
