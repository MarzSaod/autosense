import Card from '../../components/ui/Card.jsx'

function formatChartDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z')
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export default function BookingTrendChart({ data }) {
  if (!data || data.length === 0) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Booking Trend</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const maxVal = Math.max(...data.map((d) => d.total), 1)

  return (
    <Card>
      <h3 className="text-base font-semibold text-navy mb-4">Booking Trend</h3>
      <div className="flex items-end gap-px" style={{ height: 160 }}>
        {data.map((d) => (
          <div
            key={d.date}
            title={`${formatChartDate(d.date)}: ${d.total} total, ${d.completed} completed`}
            className="flex-1 min-w-0 flex flex-col justify-end"
            style={{ height: '100%' }}
          >
            <div
              className="w-full rounded-t-sm"
              style={{
                height: `${(d.total / maxVal) * 100}%`,
                minHeight: d.total > 0 ? 4 : 1,
                background: d.total > 0 ? 'var(--color-teal)' : 'var(--color-line)',
                transition: 'height 0.2s ease',
              }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between mt-2 text-xs text-muted">
        <span>{formatChartDate(data[0].date)}</span>
        <span>{formatChartDate(data[data.length - 1].date)}</span>
      </div>
    </Card>
  )
}
