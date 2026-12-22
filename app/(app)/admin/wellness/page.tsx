import { redirect } from 'next/navigation'

// Zivic Nexus does not collect or monitor employee wellness data in company databases.
// All wellness activity stays strictly private in each user's browser localStorage.
export default function AdminWellnessPage() {
  redirect('/wellness')
}
