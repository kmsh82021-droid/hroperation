import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/actions/auth'
import WellnessEventsClient from './wellness-events-client'

export default async function WellnessEventsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // Personal wellness events & reminders are strictly stored in browser localStorage.
  return <WellnessEventsClient userId={user.id} />
}
