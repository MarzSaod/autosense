import { useState, useEffect } from 'react'
import { Card } from '../components/ui/Card.jsx'
import { Skeleton } from '../components/ui/Skeleton.jsx'
import { getChartData } from '../api/admin.js'

function formatChartDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z')
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export default function BookingTrendChart() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    getChartData()
      .then((d) => setData(d.bookingsByDay || []))
      .catch(() => setData([]))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Card><Skeleton style={{ height: 200 }} /></Card>
  if (!data || data.length === 0) return null

  const max = Math.max(...data.map((d) => d.count), 1)

  return (
    <Card>
      <h3 style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 600 }}>Booking Trend (30 days)</h3>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 160 }}>
        {data.map((d) => (
          <div
            key={d.date}
            title={`${formatChartDate(d.date)}: ${d.count}`}
            style={{
              flex: 1,
              minWidth: 0,
              height: `${(d.count / max) * 100}%`,
              minHeight: d.count > 0 ? 4 : 1,
              background: d.count > 0 ? 'var(--color-primary, #2563eb)' : 'var(--color-border, #e5e7eb)',
              borderRadius: '2px 2px 0 0',
              transition: 'height 0.2s ease',
            }}
          />
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 11, color: 'var(--color-text-secondary, #6b7280)' }}>
        <span>{formatChartDate(data[0].date)}</span>
        <span>{formatChartDate(data[data.length - 1].date)}</span>
      </div>
    </Card>
  )
}
