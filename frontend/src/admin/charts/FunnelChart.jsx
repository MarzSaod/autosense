import Card from '../../components/ui/Card.jsx'

export default function FunnelChart({ data }) {
  if (!data) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Estimate to Booking Funnel</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const { estimatesCreated, estimatesConvertedToBooking, conversionRate } = data
  const max = Math.max(estimatesCreated, 1)

  const steps = [
    { label: 'Estimates Created', value: estimatesCreated, pct: 100 },
    { label: 'Converted to Booking', value: estimatesConvertedToBooking, pct: conversionRate },
  ]

  return (
    <Card>
      <h3 className="text-base font-semibold text-navy mb-4">Estimate to Booking Funnel</h3>
      {estimatesCreated === 0 ? (
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      ) : (
        <div className="flex flex-col gap-4">
          {steps.map((step, i) => (
            <div key={step.label}>
              <div className="flex justify-between mb-1 text-sm">
                <span className="text-navy font-medium">{step.label}</span>
                <span className="text-muted">{step.value} ({step.pct}%)</span>
              </div>
              <div className="h-8 bg-surface rounded overflow-hidden">
                <div
                  className="h-full rounded"
                  style={{
                    width: `${(step.value / max) * 100}%`,
                    minWidth: step.value > 0 ? 8 : 0,
                    background: i === 0 ? 'var(--color-navy)' : 'var(--color-teal)',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
