import { Navigate } from 'react-router-dom'
import { useAuth } from './AuthContext.jsx'

function AdminOnlyRoute({ children }) {
  const { user } = useAuth()
  if (user && user.role !== 'admin') return <Navigate to="/admin" replace />
  return children
}

export default AdminOnlyRoute
