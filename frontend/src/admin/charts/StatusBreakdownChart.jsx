import Card from '../../components/ui/Card.jsx'

const statusBarColors = {
  pending: 'bg-amber-400',
  confirmed: 'bg-teal',
  completed: 'bg-success',
  cancelled: 'bg-danger',
}

const statusLabels = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export default function StatusBreakdownChart({ data }) {
  if (!data || data.length === 0) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Status Breakdown</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const total = data.reduce((s, d) => s + d.count, 0)

  return (
    <Card>
      <h3 className="text-base font-semibold text-navy mb-4">Status Breakdown</h3>
      <div className="flex flex-col gap-3">
        {data.map((d) => (
          <div key={d.status}>
            <div className="flex justify-between mb-1 text-sm">
              <span className="text-navy font-medium">{statusLabels[d.status] || d.status}</span>
              <span className="text-muted">{d.count}</span>
            </div>
            <div className="h-2 bg-surface rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${statusBarColors[d.status] || 'bg-muted'}`}
                style={{
                  width: total > 0 ? `${(d.count / total) * 100}%` : '0%',
                  transition: 'width 0.3s ease',
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
