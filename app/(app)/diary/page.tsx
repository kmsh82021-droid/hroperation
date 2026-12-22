import { redirect } from "next/navigation"
import { getCurrentUser } from "@/lib/actions/auth"
import { DiaryClient } from "./diary-client"

export default async function DiaryPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // Diary entries are strictly private and stored exclusively in browser localStorage.
  // Zero diary data is fetched from or stored in any Zivic Nexus company database.
  return <DiaryClient userId={user.id} />
}
