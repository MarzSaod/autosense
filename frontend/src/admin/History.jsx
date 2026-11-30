import { useState, useEffect, useRef, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import Input from '../components/ui/Input.jsx'
import Skeleton from '../components/ui/Skeleton.jsx'
import Button from '../components/ui/Button.jsx'
import { Search, Check } from '../components/ui/Icon.jsx'
import { searchHistory, getVehicleHistory, getCustomerHistory } from '../api/admin.js'

const statusColors = {
  pending: 'bg-amber-100 text-amber-700',
  confirmed: 'bg-teal-soft text-teal-dark',
  completed: 'bg-success text-white',
  cancelled: 'bg-red-50 text-red-600',
}

function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full capitalize ${statusColors[status] || ''}`}
    >
      {status === 'completed' && <Check className="h-3 w-3" />}
      {status}
    </span>
  )
}

function BookingRow({ booking }) {
  return (
    <div className="flex items-center justify-between py-3 border-b border-line last:border-0">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-navy">{booking.appointmentDate}</span>
          <span className="text-xs text-muted">{booking.appointmentTime}</span>
          <StatusBadge status={booking.status} />
        </div>
        <p className="text-sm text-slate mt-0.5">{(booking.services || []).join(', ')}</p>
        {booking.notes && <p className="text-xs text-muted mt-0.5 italic">{booking.notes}</p>}
      </div>
    </div>
  )
}

function VehicleView({ params, onBack }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    setLoading(true)
    setError(null)
    getVehicleHistory(params)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [params])

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    )
  }

  if (error) {
    return (
      <div>
        <button type="button" onClick={onBack} className="text-sm text-teal hover:text-teal-dark mb-4">&larr; Back to search</button>
        <p className="text-center text-red-500 py-8">{error}</p>
      </div>
    )
  }

  if (!data) return null

  const { vehicle, owner, summary, bookings } = data

  return (
    <div>
      <button type="button" onClick={onBack} className="text-sm text-teal hover:text-teal-dark mb-4">&larr; Back to search</button>

      <h2 className="text-xl font-bold text-navy mb-1">
        {vehicle.year} {vehicle.make} {vehicle.model}
      </h2>
      {vehicle.vin && <p className="text-sm text-muted font-mono mb-4">{vehicle.vin}</p>}

      <div className="bg-surface rounded-xl border border-line/60 p-4 mb-6">
        <p className="text-sm text-navy"><span className="text-muted">Owner:</span> {owner.name} &middot; {owner.email}{owner.phone ? ` · ${owner.phone}` : ''}</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-xl font-bold text-navy">{summary.totalVisits}</p>
          <p className="text-xs text-muted">Total Visits</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-xl font-bold text-navy">{summary.completed}</p>
          <p className="text-xs text-muted">Completed</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-xl font-bold text-navy">{summary.cancelled}</p>
          <p className="text-xs text-muted">Cancelled</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-sm font-medium text-navy">{summary.firstVisit}</p>
          <p className="text-xs text-muted">First Visit</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-sm font-medium text-navy">{summary.lastVisit}</p>
          <p className="text-xs text-muted">Last Visit</p>
        </div>
      </div>

      <h3 className="text-lg font-semibold text-navy mb-3">Visit Timeline</h3>
      <div className="bg-white rounded-xl border border-line/60 p-4">
        {bookings.map((b) => (
          <BookingRow key={b.id} booking={b} />
        ))}
      </div>
    </div>
  )
}

function CustomerView({ email, onBack, onViewVehicle }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    setLoading(true)
    setError(null)
    getCustomerHistory(email)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [email])

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    )
  }

  if (error) {
    return (
      <div>
        <button type="button" onClick={onBack} className="text-sm text-teal hover:text-teal-dark mb-4">&larr; Back to search</button>
        <p className="text-center text-red-500 py-8">{error}</p>
      </div>
    )
  }

  if (!data) return null

  const { customer, vehicles, summary, bookings } = data

  return (
    <div>
      <button type="button" onClick={onBack} className="text-sm text-teal hover:text-teal-dark mb-4">&larr; Back to search</button>

      <h2 className="text-xl font-bold text-navy mb-1">{customer.name}</h2>
      <p className="text-sm text-muted mb-4">{customer.email}{customer.phone ? ` · ${customer.phone}` : ''}</p>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-xl font-bold text-navy">{summary.totalVisits}</p>
          <p className="text-xs text-muted">Total Visits</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-xl font-bold text-navy">{summary.completed}</p>
          <p className="text-xs text-muted">Completed</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-xl font-bold text-navy">{summary.cancelled}</p>
          <p className="text-xs text-muted">Cancelled</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-sm font-medium text-navy">{summary.firstVisit}</p>
          <p className="text-xs text-muted">First Visit</p>
        </div>
        <div className="bg-surface rounded-lg p-3 text-center">
          <p className="text-sm font-medium text-navy">{summary.lastVisit}</p>
          <p className="text-xs text-muted">Last Visit</p>
        </div>
      </div>

      {vehicles.length > 0 && (
        <>
          <h3 className="text-lg font-semibold text-navy mb-3">Vehicles</h3>
          <div className="flex flex-col gap-2 mb-6">
            {vehicles.map((v, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onViewVehicle(v)}
                className="text-left bg-surface rounded-lg border border-line/60 p-3 hover:bg-teal-soft/20 transition-colors"
              >
                <span className="text-sm font-medium text-navy">
                  {v.year} {v.make} {v.model}
                </span>
                {v.vin && <span className="text-xs text-muted font-mono ml-2">{v.vin}</span>}
              </button>
            ))}
          </div>
        </>
      )}

      <h3 className="text-lg font-semibold text-navy mb-3">All Visits</h3>
      <div className="bg-white rounded-xl border border-line/60 p-4">
        {bookings.map((b) => (
          <div key={b.id}>
            <div className="flex items-center gap-2 text-xs text-muted mb-1">
              <span>{b.vehicleYear} {b.vehicleMake} {b.vehicleModel}</span>
              {b.vin && <span className="font-mono">{b.vin}</span>}
            </div>
            <BookingRow booking={b} />
          </div>
        ))}
      </div>
    </div>
  )
}

function History() {
  const [searchParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [view, setView] = useState(null)
  const debounceRef = useRef(null)
  const initializedRef = useRef(false)

  useEffect(() => {
    if (initializedRef.current) return
    initializedRef.current = true
    const viewParam = searchParams.get('view')
    if (viewParam === 'vehicle') {
      const vin = searchParams.get('vin')
      if (vin) {
        setView({ type: 'vehicle', params: { vin } })
      } else {
        const email = searchParams.get('email')
        const make = searchParams.get('make')
        const model = searchParams.get('model')
        const year = searchParams.get('year')
        if (email && make && model && year) {
          setView({ type: 'vehicle', params: { email, make, model, year } })
        }
      }
    } else if (viewParam === 'customer') {
      const email = searchParams.get('email')
      if (email) setView({ type: 'customer', email })
    }
  }, [searchParams])

  const doSearch = useCallback(async (q) => {
    if (!q.trim()) {
      setResults(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await searchHistory(q)
      setResults(data)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => doSearch(search), 400)
    return () => clearTimeout(debounceRef.current)
  }, [search, doSearch])

  function handleVehicleClick(v) {
    if (v.vin) {
      setView({ type: 'vehicle', params: { vin: v.vin } })
    } else {
      setView({ type: 'vehicle', params: { email: v.email, make: v.make, model: v.model, year: v.year } })
    }
  }

  function handleCustomerClick(c) {
    setView({ type: 'customer', email: c.email })
  }

  function handleBack() {
    setView(null)
  }

  if (view) {
    if (view.type === 'vehicle') {
      return (
        <div className="flex flex-col gap-6">
          <h1 className="text-2xl font-bold text-navy">History</h1>
          <VehicleView params={view.params} onBack={handleBack} />
        </div>
      )
    }
    if (view.type === 'customer') {
      return (
        <div className="flex flex-col gap-6">
          <h1 className="text-2xl font-bold text-navy">History</h1>
          <CustomerView
            email={view.email}
            onBack={handleBack}
            onViewVehicle={handleVehicleClick}
          />
        </div>
      )
    }
  }

  const hasResults = results && (results.vehicles?.length > 0 || results.customers?.length > 0)
  const noResults = results && !hasResults && search.trim()

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-navy">History</h1>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!pl-10"
          placeholder="Search by VIN, email, phone, or name"
        />
      </div>

      {loading && (
        <div className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      )}

      {error && <p className="text-center text-red-500 py-8">{error}</p>}

      {noResults && <p className="text-center text-muted py-16">No matches</p>}

      {!loading && hasResults && (
        <div className="flex flex-col gap-8">
          {results.vehicles?.length > 0 && (
            <div>
              <h2 className="text-lg font-semibold text-navy mb-3">Vehicles</h2>
              <div className="flex flex-col gap-2">
                {results.vehicles.map((v, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => handleVehicleClick(v)}
                    className="text-left bg-white rounded-xl shadow-card border border-line/60 p-4 hover:bg-surface/50 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-navy">
                          {v.year} {v.make} {v.model}
                        </p>
                        {v.vin && <p className="text-xs text-muted font-mono">{v.vin}</p>}
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium text-navy">{v.visitCount} visit{v.visitCount !== 1 ? 's' : ''}</p>
                        <p className="text-xs text-muted">Last: {v.lastVisit}</p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.customers?.length > 0 && (
            <div>
              <h2 className="text-lg font-semibold text-navy mb-3">Customers</h2>
              <div className="flex flex-col gap-2">
                {results.customers.map((c, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => handleCustomerClick(c)}
                    className="text-left bg-white rounded-xl shadow-card border border-line/60 p-4 hover:bg-surface/50 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-navy">{c.name}</p>
                        <p className="text-xs text-muted">{c.email}{c.phone ? ` · ${c.phone}` : ''}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium text-navy">{c.visitCount} visit{c.visitCount !== 1 ? 's' : ''}</p>
                        <p className="text-xs text-muted">Last: {c.lastVisit}</p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default History
