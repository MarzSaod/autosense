import Card from '../../components/ui/Card.jsx'

function formatHour(h) {
  if (h === 0) return '12a'
  if (h < 12) return h + 'a'
  if (h === 12) return '12p'
  return (h - 12) + 'p'
}

export default function HourChart({ data }) {
  if (!data || data.length === 0) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Bookings by Hour</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const hasAny = data.some((d) => d.count > 0)
  if (!hasAny) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Bookings by Hour</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const active = data.filter((d) => d.count > 0 || (d.hour >= 7 && d.hour <= 19))
  const maxVal = Math.max(...active.map((d) => d.count), 1)

  return (
    <Card>
      <h3 className="text-base font-semibold text-navy mb-4">Bookings by Hour</h3>
      <div className="flex items-end gap-px overflow-x-auto" style={{ height: 140 }}>
        {active.map((d) => (
          <div key={d.hour} className="flex-1 min-w-3 flex flex-col items-center gap-1">
            <div className="w-full flex justify-center" style={{ height: 100 }}>
              <div
                className="w-full max-w-6 rounded-t-sm"
                style={{
                  height: `${(d.count / maxVal) * 100}%`,
                  minHeight: d.count > 0 ? 4 : 1,
                  background: d.count > 0 ? 'var(--color-teal)' : 'var(--color-line)',
                  transition: 'height 0.2s ease',
                }}
              />
            </div>
            <span className="text-[10px] text-muted">{formatHour(d.hour)}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}
