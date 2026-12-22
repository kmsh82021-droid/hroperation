import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/actions/auth'
import MyJourneyClient from './my-journey-client'

export default async function MyJourneyPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // Wellness history is strictly local to the user's browser.
  return <MyJourneyClient userId={user.id} />
}
