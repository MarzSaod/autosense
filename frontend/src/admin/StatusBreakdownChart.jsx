import { useState, useEffect } from 'react'
import { Card } from '../components/ui/Card.jsx'
import { Skeleton } from '../components/ui/Skeleton.jsx'
import { getChartData } from '../api/admin.js'

const statusBarColors = {
  pending: '#f59e0b',
  confirmed: '#3b82f6',
  completed: '#10b981',
  cancelled: '#ef4444',
}

export default function StatusBreakdownChart() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    getChartData()
      .then((d) => setData(d.bookingsByStatus || []))
      .catch(() => setData([]))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Card><Skeleton style={{ height: 200 }} /></Card>
  if (!data || data.length === 0) return null

  const total = data.reduce((s, d) => s + d.count, 0)

  return (
    <Card>
      <h3 style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 600 }}>Status Breakdown</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {data.map((d) => (
          <div key={d.status}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 13 }}>
              <span style={{ textTransform: 'capitalize' }}>{d.status === 'completed' ? 'Completed' : d.status}</span>
              <span style={{ color: 'var(--color-text-secondary, #6b7280)' }}>{d.count}</span>
            </div>
            <div style={{ height: 8, background: 'var(--color-border, #e5e7eb)', borderRadius: 4 }}>
              <div
                style={{
                  height: '100%',
                  width: total > 0 ? `${(d.count / total) * 100}%` : '0%',
                  background: statusBarColors[d.status] || '#6b7280',
                  borderRadius: 4,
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
