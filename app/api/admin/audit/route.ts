import { NextResponse } from 'next/server'

// CERT-In Directions (2022) & DPDP Rules 2025 Rule 6(1)(e):
// Security and access audit logs are strictly append-only and immutable
// for a minimum 180-day / 1-year retention window. Deletion is prohibited.
export async function DELETE() {
  return NextResponse.json(
    {
      error:
        'Audit logs are immutable and cannot be deleted or cleared (CERT-In 180-day retention & DPDP Rules 2025 Rule 6(1)(e)).',
    },
    { status: 405 }
  )
}
