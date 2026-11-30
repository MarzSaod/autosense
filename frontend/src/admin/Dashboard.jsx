import { useState, useEffect, useCallback, useReducer } from 'react'
import { useNavigate } from 'react-router-dom'
import Card from '../components/ui/Card.jsx'
import Skeleton from '../components/ui/Skeleton.jsx'
import Button from '../components/ui/Button.jsx'
import { Check, ChevronLeft, ChevronRight } from '../components/ui/Icon.jsx'
import { useAuth } from './AuthContext.jsx'
import { getAdminStats, getSchedule, updateBooking, getActivity } from '../api/admin.js'

const statusColors = {
  pending: 'bg-amber-100 text-amber-700',
  confirmed: 'bg-teal-soft text-teal-dark',
  completed: 'bg-success text-white',
  cancelled: 'bg-red-50 text-red-600',
}

const statusDotColors = {
  pending: 'bg-amber-400',
  confirmed: 'bg-teal',
  completed: 'bg-success',
  cancelled: 'bg-danger',
}

const activityDotColors = {
  booking_created: 'bg-teal',
  booking_updated: 'bg-amber-400',
  contact_received: 'bg-navy',
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function dateKey(d) {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return dateKey(d)
}

function getMonday(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z')
  const dow = d.getUTCDay()
  const diff = dow === 0 ? -6 : 1 - dow
  d.setUTCDate(d.getUTCDate() + diff)
  return dateKey(d)
}

function getWeekDates(mondayStr) {
  return Array.from({ length: 7 }, (_, i) => addDays(mondayStr, i))
}

function formatDateLong(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z')
  return d.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

function formatDateShort(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z')
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
}

function formatTime(timeStr) {
  if (!timeStr) return ''
  const [h, m] = timeStr.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 || 12
  return `${hour}:${String(m).padStart(2, '0')} ${ampm}`
}

function dayNameForDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z')
  return DAY_NAMES[d.getUTCDay()]
}

function isDayClosed(dateStr, shopHours) {
  if (!shopHours) return false
  const dayName = dayNameForDate(dateStr)
  const hours = shopHours[dayName]
  return !hours || !hours.open || !hours.close
}

function formatRelativeTime(timestamp) {
  const now = Date.now()
  const then = new Date(timestamp).getTime()
  const diffMs = now - then
  const diffMin = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? '' : 's'} ago`
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? '' : 's'} ago`
  if (diffDays === 1) return 'Yesterday'

  return new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function StatusChip({ status }) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full capitalize ${statusColors[status] || ''}`}
    >
      {status === 'completed' && <Check className="h-3 w-3" />}
      {status}
    </span>
  )
}

function StatStrip({ stats, loading, isAdmin }) {
  const items = [
    { label: "Today's Bookings", value: stats?.todayBookings, show: true },
    { label: 'Pending', value: stats?.pendingBookings, show: true, highlight: true },
    { label: 'Unread Messages', value: stats?.unreadMessages, show: true },
    { label: 'Active Services', value: stats?.services, show: isAdmin },
    { label: 'Gallery Photos', value: stats?.galleryImages, show: isAdmin },
  ].filter((i) => i.show)

  return (
    <div className={`grid grid-cols-2 sm:grid-cols-3 ${isAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-3'} gap-3`}>
      {items.map((item) => (
        <div
          key={item.label}
          className={`rounded-xl border border-line/60 shadow-card px-4 py-3 ${item.highlight && item.value > 0 ? '!bg-amber-50' : 'bg-white'}`}
        >
          {loading ? (
            <>
              <Skeleton className="h-7 w-12 mb-1" />
              <Skeleton className="h-3.5 w-20" />
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-navy">{item.value ?? 0}</p>
              <p className="text-xs text-muted mt-0.5">{item.label}</p>
            </>
          )}
        </div>
      ))}
    </div>
  )
}

function TodaySchedule({ bookings, loading, error, onRetry, onAction, actionStates, shopToday, onRowClick }) {
  if (loading) {
    return (
      <Card>
        <Skeleton className="h-6 w-40 mb-4" />
        <div className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      </Card>
    )
  }

  if (error) {
    return (
      <Card>
        <h2 className="text-lg font-semibold text-navy mb-3">Today's Schedule</h2>
        <div className="text-center py-8">
          <p className="text-red-500 text-sm mb-3">{error}</p>
          <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>
        </div>
      </Card>
    )
  }

  const todayBookings = bookings
    .filter((b) => b.appointmentDate === shopToday)
    .sort((a, b) => (a.appointmentTime || '').localeCompare(b.appointmentTime || ''))

  return (
    <Card>
      <h2 className="text-lg font-semibold text-navy mb-4">Today's Schedule</h2>
      {todayBookings.length === 0 ? (
        <p className="text-center text-muted py-8">No appointments today.</p>
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {todayBookings.map((b) => {
            const state = actionStates[b.id]
            return (
              <div
                key={b.id}
                className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 py-3 cursor-pointer hover:bg-surface/50 transition-colors rounded px-2 -mx-2"
                onClick={() => onRowClick(b.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onRowClick(b.id) }}
              >
                <span className="text-sm font-medium text-navy w-20 shrink-0">
                  {formatTime(b.appointmentTime)}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-navy truncate">{b.customerName}</p>
                  <p className="text-xs text-muted truncate">
                    {b.vehicleYear} {b.vehicleMake} {b.vehicleModel}
                    {b.services?.length > 0 && ` · ${b.services.join(', ')}`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <StatusChip status={b.status} />
                  {b.status === 'pending' && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={(e) => { e.stopPropagation(); onAction(b.id, 'confirmed') }}
                        loading={state?.action === 'confirmed'}
                        disabled={!!state?.action}
                        className="!h-7 !px-2 !text-xs"
                      >
                        Confirm
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(e) => { e.stopPropagation(); onAction(b.id, 'cancelled') }}
                        loading={state?.action === 'cancelled'}
                        disabled={!!state?.action}
                        className="!h-7 !px-2 !text-xs !text-red-500 hover:!text-red-700"
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                  {b.status === 'confirmed' && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={(e) => { e.stopPropagation(); onAction(b.id, 'completed') }}
                        loading={state?.action === 'completed'}
                        disabled={!!state?.action}
                        className="!h-7 !px-2 !text-xs"
                      >
                        Mark as Completed
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(e) => { e.stopPropagation(); onAction(b.id, 'cancelled') }}
                        loading={state?.action === 'cancelled'}
                        disabled={!!state?.action}
                        className="!h-7 !px-2 !text-xs !text-red-500 hover:!text-red-700"
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
                {state?.message && (
                  <p className="text-xs text-teal">{state.message}</p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

function WeekSchedule({ bookings, loading, error, onRetry, weekMonday, onWeekChange, shopToday, shopHours, onCardClick }) {
  const [showCancelled, setShowCancelled] = useState(false)
  const weekDates = getWeekDates(weekMonday)

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-6 w-48 mb-4" />
        <div className="grid grid-cols-7 gap-2">
          {Array.from({ length: 7 }, (_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-lg" />
          ))}
        </div>
      </Card>
    )
  }

  if (error) {
    return (
      <Card>
        <h2 className="text-lg font-semibold text-navy mb-3">Week Schedule</h2>
        <div className="text-center py-8">
          <p className="text-red-500 text-sm mb-3">{error}</p>
          <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>
        </div>
      </Card>
    )
  }

  const bookingsByDate = {}
  for (const b of bookings) {
    if (!showCancelled && b.status === 'cancelled') continue
    const d = b.appointmentDate
    if (!bookingsByDate[d]) bookingsByDate[d] = []
    bookingsByDate[d].push(b)
  }

  for (const d of Object.keys(bookingsByDate)) {
    bookingsByDate[d].sort((a, b) => (a.appointmentTime || '').localeCompare(b.appointmentTime || ''))
  }

  return (
    <Card>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <h2 className="text-lg font-semibold text-navy">Week Schedule</h2>
        <div className="flex items-center gap-2 flex-wrap">
          <label className="inline-flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={(e) => setShowCancelled(e.target.checked)}
              className="rounded border-line text-teal focus:ring-teal h-3.5 w-3.5"
            />
            Show cancelled
          </label>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onWeekChange(-1)}
              className="!h-7 !w-7 !p-0"
              aria-label="Previous week"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onWeekChange(0)}
              className="!h-7 !px-2 !text-xs"
            >
              This week
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onWeekChange(1)}
              className="!h-7 !w-7 !p-0"
              aria-label="Next week"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      <div className="hidden md:grid grid-cols-7 gap-2">
        {weekDates.map((d, i) => {
          const isToday = d === shopToday
          const closed = isDayClosed(d, shopHours)
          const dayBookings = bookingsByDate[d] || []

          return (
            <div
              key={d}
              className={`rounded-lg border p-2 min-h-[120px] ${
                isToday
                  ? 'border-teal bg-teal-soft/20'
                  : closed
                    ? 'border-line/40 bg-surface/50'
                    : 'border-line/60 bg-white'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className={`text-xs font-semibold ${isToday ? 'text-teal' : 'text-navy'}`}>
                  {SHORT_DAYS[i]}
                </span>
                <span className={`text-xs ${isToday ? 'text-teal font-bold' : 'text-muted'}`}>
                  {formatDateShort(d)}
                </span>
              </div>
              {closed ? (
                <p className="text-xs text-muted italic">Closed</p>
              ) : (
                <>
                  {dayBookings.length > 0 && (
                    <p className="text-xs text-muted mb-1.5">{dayBookings.length} appt{dayBookings.length !== 1 ? 's' : ''}</p>
                  )}
                  <div className="flex flex-col gap-1">
                    {dayBookings.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => onCardClick(b.id)}
                        className="text-left rounded px-1.5 py-1 bg-surface/80 hover:bg-surface transition-colors"
                      >
                        <div className="flex items-center gap-1">
                          <span className={`shrink-0 h-1.5 w-1.5 rounded-full ${statusDotColors[b.status] || 'bg-muted'}`} />
                          <span className="text-[11px] text-navy font-medium truncate">
                            {formatTime(b.appointmentTime)}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted truncate">{b.customerName}</p>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>

      <div className="md:hidden flex flex-col gap-2">
        {weekDates.map((d, i) => {
          const isToday = d === shopToday
          const closed = isDayClosed(d, shopHours)
          const dayBookings = bookingsByDate[d] || []

          return (
            <div
              key={d}
              className={`rounded-lg border p-3 ${
                isToday
                  ? 'border-teal bg-teal-soft/20'
                  : closed
                    ? 'border-line/40 bg-surface/50'
                    : 'border-line/60 bg-white'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className={`text-sm font-semibold ${isToday ? 'text-teal' : 'text-navy'}`}>
                  {SHORT_DAYS[i]} {formatDateShort(d)}
                </span>
                {closed ? (
                  <span className="text-xs text-muted italic">Closed</span>
                ) : dayBookings.length > 0 ? (
                  <span className="text-xs text-muted">{dayBookings.length} appt{dayBookings.length !== 1 ? 's' : ''}</span>
                ) : null}
              </div>
              {!closed && dayBookings.length > 0 && (
                <div className="flex flex-col gap-1 mt-1">
                  {dayBookings.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onCardClick(b.id)}
                      className="text-left flex items-center gap-2 rounded px-2 py-1.5 bg-surface/80 hover:bg-surface transition-colors"
                    >
                      <span className={`shrink-0 h-2 w-2 rounded-full ${statusDotColors[b.status] || 'bg-muted'}`} />
                      <span className="text-xs text-navy font-medium">{formatTime(b.appointmentTime)}</span>
                      <span className="text-xs text-muted truncate flex-1">{b.customerName}</span>
                      <StatusChip status={b.status} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

function ActivityFeed({ data, loading }) {
  if (loading) {
    return (
      <Card>
        <Skeleton className="h-5 w-32 mb-4" />
        <div className="flex flex-col gap-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </Card>
    )
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold text-navy mb-4">Recent Activity</h2>
      <div className="max-h-[400px] overflow-y-auto">
        <div className="flex flex-col divide-y divide-line">
          {data.map((event, i) => (
            <div key={i} className="flex items-center gap-3 py-3">
              <span
                className={`shrink-0 h-2.5 w-2.5 rounded-full ${activityDotColors[event.type] || 'bg-muted'}`}
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-navy">{event.title}</p>
                <p className="text-xs text-muted truncate">{event.detail}</p>
              </div>
              <span className="text-xs text-muted whitespace-nowrap shrink-0">
                {formatRelativeTime(event.timestamp)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}

function actionReducer(state, action) {
  switch (action.type) {
    case 'start':
      return { ...state, [action.id]: { action: action.status } }
    case 'done':
      return { ...state, [action.id]: { message: action.message } }
    case 'clear': {
      const next = { ...state }
      delete next[action.id]
      return next
    }
    default:
      return state
  }
}

function Dashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const isAdmin = user?.role === 'admin'

  const [stats, setStats] = useState(null)
  const [statsLoading, setStatsLoading] = useState(true)

  const [scheduleData, setScheduleData] = useState(null)
  const [scheduleLoading, setScheduleLoading] = useState(true)
  const [scheduleError, setScheduleError] = useState(null)

  const [weekMonday, setWeekMonday] = useState(null)
  const [weekData, setWeekData] = useState(null)
  const [weekLoading, setWeekLoading] = useState(true)
  const [weekError, setWeekError] = useState(null)

  const [activity, setActivity] = useState(null)
  const [activityLoading, setActivityLoading] = useState(true)

  const [actionStates, dispatchAction] = useReducer(actionReducer, {})

  const loadSchedule = useCallback(async () => {
    setScheduleLoading(true)
    setScheduleError(null)
    try {
      const today = new Date().toISOString().slice(0, 10)
      const data = await getSchedule(today, today)
      setScheduleData(data)
      if (!weekMonday) {
        const monday = getMonday(data.shopToday)
        setWeekMonday(monday)
      }
    } catch (e) {
      setScheduleError(e.message)
    } finally {
      setScheduleLoading(false)
    }
  }, [weekMonday])

  const loadWeek = useCallback(async (monday) => {
    if (!monday) return
    setWeekLoading(true)
    setWeekError(null)
    try {
      const sunday = addDays(monday, 6)
      const data = await getSchedule(monday, sunday)
      setWeekData(data)
    } catch (e) {
      setWeekError(e.message)
    } finally {
      setWeekLoading(false)
    }
  }, [])

  useEffect(() => {
    getAdminStats()
      .then(setStats)
      .catch(() => {})
      .finally(() => setStatsLoading(false))

    loadSchedule()

    getActivity()
      .then(setActivity)
      .catch(() => {})
      .finally(() => setActivityLoading(false))
  }, [loadSchedule])

  useEffect(() => {
    if (weekMonday) loadWeek(weekMonday)
  }, [weekMonday, loadWeek])

  function handleWeekChange(dir) {
    if (!scheduleData) return
    if (dir === 0) {
      setWeekMonday(getMonday(scheduleData.shopToday))
    } else {
      setWeekMonday((prev) => addDays(prev, dir * 7))
    }
  }

  async function handleAction(bookingId, newStatus) {
    dispatchAction({ type: 'start', id: bookingId, status: newStatus })
    try {
      const result = await updateBooking(bookingId, { status: newStatus })
      const msg = result.emailSent
        ? `Updated to ${newStatus}. Email sent.`
        : `Updated to ${newStatus}. Email not sent.`
      dispatchAction({ type: 'done', id: bookingId, message: msg })

      setScheduleData((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          bookings: prev.bookings.map((b) =>
            b.id === bookingId ? { ...b, status: newStatus } : b
          ),
        }
      })
      setWeekData((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          bookings: prev.bookings.map((b) =>
            b.id === bookingId ? { ...b, status: newStatus } : b
          ),
        }
      })

      setTimeout(() => dispatchAction({ type: 'clear', id: bookingId }), 3000)
    } catch {
      dispatchAction({ type: 'done', id: bookingId, message: 'Update failed.' })
      setTimeout(() => dispatchAction({ type: 'clear', id: bookingId }), 3000)
    }
  }

  function handleRowClick(bookingId) {
    navigate(`/admin/bookings?open=${bookingId}`)
  }

  const shopToday = scheduleData?.shopToday || new Date().toISOString().slice(0, 10)
  const todayBookings = scheduleData?.bookings || []
  const todayActive = todayBookings.filter(
    (b) => b.appointmentDate === shopToday && b.status !== 'cancelled'
  )
  const todayPending = todayActive.filter((b) => b.status === 'pending')

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-navy">{formatDateLong(shopToday)}</h1>
        {!scheduleLoading && (
          <p className="text-sm text-muted mt-1">
            {todayActive.length} appointment{todayActive.length !== 1 ? 's' : ''} today
            {todayPending.length > 0 && `, ${todayPending.length} pending`}
          </p>
        )}
      </div>

      <StatStrip
        stats={{
          ...stats,
          todayBookings: todayActive.length,
        }}
        loading={statsLoading && scheduleLoading}
        isAdmin={isAdmin}
      />

      <TodaySchedule
        bookings={todayBookings}
        loading={scheduleLoading}
        error={scheduleError}
        onRetry={loadSchedule}
        onAction={handleAction}
        actionStates={actionStates}
        shopToday={shopToday}
        onRowClick={handleRowClick}
      />

      <WeekSchedule
        bookings={weekData?.bookings || []}
        loading={weekLoading}
        error={weekError}
        onRetry={() => loadWeek(weekMonday)}
        weekMonday={weekMonday || getMonday(shopToday)}
        onWeekChange={handleWeekChange}
        shopToday={shopToday}
        shopHours={weekData?.shopHours || scheduleData?.shopHours}
        onCardClick={handleRowClick}
      />

      <ActivityFeed data={activity || []} loading={activityLoading} />
    </div>
  )
}

export default Dashboard
