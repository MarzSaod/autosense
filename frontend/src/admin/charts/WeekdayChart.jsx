import Card from '../../components/ui/Card.jsx'

export default function WeekdayChart({ data }) {
  if (!data || data.length === 0) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Bookings by Weekday</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const maxVal = Math.max(...data.map((d) => d.count), 1)

  return (
    <Card>
      <h3 className="text-base font-semibold text-navy mb-4">Bookings by Weekday</h3>
      <div className="flex items-end gap-2" style={{ height: 140 }}>
        {data.map((d) => (
          <div key={d.day} className="flex-1 flex flex-col items-center gap-1">
            <span className="text-xs text-muted font-medium">{d.count}</span>
            <div className="w-full flex justify-center" style={{ height: 100 }}>
              <div
                className="w-full max-w-8 rounded-t-sm bg-teal"
                style={{
                  height: `${(d.count / maxVal) * 100}%`,
                  minHeight: d.count > 0 ? 4 : 1,
                  background: d.count > 0 ? 'var(--color-teal)' : 'var(--color-line)',
                  transition: 'height 0.2s ease',
                }}
              />
            </div>
            <span className="text-xs text-muted">{d.day.slice(0, 3)}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}
