import Card from '../../components/ui/Card.jsx'

export default function TopServicesChart({ data }) {
  if (!data || data.length === 0) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-navy mb-4">Top Services</h3>
        <p className="text-sm text-muted text-center py-8">No data for this period</p>
      </Card>
    )
  }

  const maxCount = Math.max(...data.map((d) => d.bookingCount), 1)

  return (
    <Card>
      <h3 className="text-base font-semibold text-navy mb-4">Top Services</h3>
      <div className="flex flex-col gap-3">
        {data.map((d) => (
          <div key={d.name}>
            <div className="flex justify-between mb-1 text-sm">
              <span className="text-navy font-medium truncate mr-2">{d.name}</span>
              <span className="text-muted whitespace-nowrap">{d.bookingCount} bookings · ${d.estimatedRevenue.toLocaleString()}</span>
            </div>
            <div className="h-2 bg-surface rounded-full overflow-hidden">
              <div
                className="h-full rounded-full bg-teal"
                style={{
                  width: `${(d.bookingCount / maxCount) * 100}%`,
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
