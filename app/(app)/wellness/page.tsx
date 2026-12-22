import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/actions/auth'
import WellnessHubClient from './wellness-hub-client'

export default async function WellnessHubPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // All wellness check-ins, logs, and reminders are stored strictly in browser localStorage.
  return <WellnessHubClient userId={user.id} />
}
