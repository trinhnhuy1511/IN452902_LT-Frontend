import { Outlet } from 'react-router'
import type { Role } from '../model/member'

export function ProtectedRoute({ role }: { role?: Role }) {
  void role
  return <Outlet />
}
