import NewVisitorForm from "./new-visitor-form"
import { redirect } from "next/navigation"
import { getServerAccessContext } from "@/lib/rbac-server"

export default async function NewVisitorBookingPage() {
  const caller = await getServerAccessContext()
  if (!caller) redirect("/login")
  if (caller.access.accessLevel === "intern") redirect("/")
  return <NewVisitorForm />
}
