import { useState, useEffect, useCallback } from 'react'
import Card from '../components/ui/Card.jsx'
import Chip from '../components/ui/Chip.jsx'
import Skeleton from '../components/ui/Skeleton.jsx'
import { getAnalytics } from '../api/admin.js'
import BookingTrendChart from './charts/BookingTrendChart.jsx'
import StatusBreakdownChart from './charts/StatusBreakdownChart.jsx'
import TopServicesChart from './charts/TopServicesChart.jsx'
import WeekdayChart from './charts/WeekdayChart.jsx'
import HourChart from './charts/HourChart.jsx'
import FunnelChart from './charts/FunnelChart.jsx'
import TopDiagnosedChart from './charts/TopDiagnosedChart.jsx'
import TopMakesChart from './charts/TopMakesChart.jsx'

const RANGES = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'all', label: 'All time' },
]

function KpiCard({ label, value, sub }) {
  return (
    <div className="rounded-xl border border-line/60 shadow-card bg-white px-4 py-3">
      <p className="text-2xl font-bold text-navy">{value}</p>
      <p className="text-xs text-muted mt-0.5">{label}</p>
      {sub && <p className="text-[10px] text-muted/70 mt-1 leading-tight">{sub}</p>}
    </div>
  )
}

function KpiSkeleton() {
  return (
    <div className="rounded-xl border border-line/60 shadow-card bg-white px-4 py-3">
      <Skeleton className="h-7 w-16 mb-1" />
      <Skeleton className="h-3.5 w-24" />
    </div>
  )
}

function ChartSkeleton() {
  return (
    <Card>
      <Skeleton className="h-5 w-40 mb-4" />
      <Skeleton className="h-40 w-full" />
    </Card>
  )
}

function Analytics() {
  const [range, setRange] = useState('30')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async (r) => {
    setLoading(true)
    setError(null)
    try {
      const result = await getAnalytics(r)
      setData(result)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(range)
  }, [range, load])

  function handleRangeChange(r) {
    if (r !== range) {
      setData(null)
      setRange(r)
    }
  }

  const kpis = data?.kpis

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-navy">Analytics</h1>

      <div className="flex flex-wrap gap-2">
        {RANGES.map((r) => (
          <Chip
            key={r.value}
            selected={range === r.value}
            onClick={() => handleRangeChange(r.value)}
          >
            {r.label}
          </Chip>
        ))}
      </div>

      {error && (
        <div className="text-center py-8">
          <p className="text-red-500 text-sm">{error}</p>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {loading ? (
          Array.from({ length: 8 }, (_, i) => <KpiSkeleton key={i} />)
        ) : (
          <>
            <KpiCard label="Total Bookings" value={kpis?.totalBookings ?? 0} />
            <KpiCard label="Completed" value={kpis?.completedBookings ?? 0} />
            <KpiCard label="Completion Rate" value={`${kpis?.completionRate ?? 0}%`} />
            <KpiCard label="Cancellation Rate" value={`${kpis?.cancellationRate ?? 0}%`} />
            <KpiCard label="New Customers" value={kpis?.newCustomers ?? 0} />
            <KpiCard label="Repeat Customers" value={kpis?.repeatCustomers ?? 0} />
            <KpiCard label="Avg / Day" value={kpis?.averageBookingsPerDay ?? 0} />
            <KpiCard
              label="Est. Revenue"
              value={`$${(kpis?.estimatedRevenue ?? 0).toLocaleString()}`}
              sub="Estimated from each service's price range. No payments are recorded."
            />
          </>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {Array.from({ length: 8 }, (_, i) => <ChartSkeleton key={i} />)}
        </div>
      ) : data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <BookingTrendChart data={data.trend} />
          <StatusBreakdownChart data={data.statusBreakdown} />
          <TopServicesChart data={data.topServices} />
          <WeekdayChart data={data.byWeekday} />
          <HourChart data={data.byHour} />
          <FunnelChart data={data.funnel} />
          <TopDiagnosedChart data={data.topDiagnosedSystems} />
          <TopMakesChart data={data.topVehicleMakes} />
        </div>
      )}
    </div>
  )
}

export default Analytics
