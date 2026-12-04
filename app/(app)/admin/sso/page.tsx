import { redirect } from "next/navigation"
import { listSsoConnections } from "@/lib/actions/sso"
import { getServerAccessContext } from "@/lib/rbac-server"
import { canManageSso } from "@/lib/rbac"
import SsoClient from "./sso-client"

export const dynamic = "force-dynamic"

export default async function AdminSsoPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (!canManageSso(caller.access.accessLevel)) redirect("/")

  const { connections } = await listSsoConnections()
  return <SsoClient initialConnections={connections} />
}
