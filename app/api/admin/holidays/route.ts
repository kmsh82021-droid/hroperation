import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getServerAccessContext } from '@/lib/rbac-server'
import { writeAuditLog } from '@/lib/audit'
import { sendEmail } from '@/lib/email'
import {
  INDIAN_FESTIVE_HOLIDAYS_BY_YEAR,
} from '@/lib/indian-festive-holidays'
import {
  buildAnnualHolidayCalendarEmailHtml,
  generateAnnualHolidayCalendarPdf,
  type HolidayCalendarEntry,
} from '@/lib/holiday-calendar-mailer'

export const dynamic = 'force-dynamic'

const ALLOWED_TIERS = new Set(['founder', 'admin', 'director', 'hr_admin'])

function canManageHolidays(accessLevel: string): boolean {
  return ALLOWED_TIERS.has(accessLevel)
}

async function fetchYearHolidays(year: number): Promise<HolidayCalendarEntry[]> {
  const start = `${year}-01-01`
  const end = `${year}-12-31`
  const { data, error } = await (supabaseAdmin as any)
    .from('calendar_events')
    .select('id, title, description, event_date, event_end_date')
    .eq('event_type', 'holiday')
    .eq('is_company_wide', true)
    .gte('event_date', start)
    .lte('event_date', end)
    .order('event_date', { ascending: true })

  if (error) throw new Error(error.message)
  return (data ?? []) as HolidayCalendarEntry[]
}

export async function GET(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const rawYear = Number(searchParams.get('year'))
  const year =
    Number.isInteger(rawYear) && rawYear >= 2024 && rawYear <= 2035
      ? rawYear
      : new Date().getFullYear()
  const format = searchParams.get('format')

  try {
    const holidays = await fetchYearHolidays(year)

    if (format === 'pdf') {
      const pdfBuf = await generateAnnualHolidayCalendarPdf({ year, holidays })
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="Zivic_Nexus_Holiday_Calendar_${year}.pdf"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    return NextResponse.json({
      year,
      holidays,
      canManage: canManageHolidays(caller.access.accessLevel),
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load holidays' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canManageHolidays(caller.access.accessLevel)) {
    return NextResponse.json(
      { error: 'Forbidden: Only Founder, Portal Admin, Director, or HR Admin can manage company holidays.' },
      { status: 403 }
    )
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, any>
  const action = String(body.action || 'add')

  try {
    if (action === 'seed_indian_defaults') {
      const year = Number(body.year)
      if (!Number.isInteger(year) || year < 2024 || year > 2035) {
        return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
      }

      const existing = await fetchYearHolidays(year)
      const existingDates = new Set(existing.map((h) => h.event_date))

      const defaults = INDIAN_FESTIVE_HOLIDAYS_BY_YEAR[year] ?? [
        { date: `${year}-01-26`, name: 'Republic Day' },
        { date: `${year}-08-15`, name: 'Independence Day' },
        { date: `${year}-10-02`, name: 'Gandhi Jayanti' },
        { date: `${year}-12-25`, name: 'Christmas Day' },
      ]

      const toInsert = defaults
        .filter((d) => !existingDates.has(d.date))
        .map((d) => ({
          user_id: caller.userId,
          title: d.name,
          description: 'Paid Company Festive / National Holiday (not counted in leaves)',
          event_date: d.date,
          event_end_date: null,
          event_type: 'holiday',
          is_all_day: true,
          is_company_wide: true,
        }))

      if (toInsert.length > 0) {
        const { error: insErr } = await (supabaseAdmin as any)
          .from('calendar_events')
          .insert(toInsert)
        if (insErr) throw new Error(insErr.message)
      }

      await writeAuditLog({
        actorId: caller.userId,
        actorEmail: caller.email,
        action: 'calendar_event_created',
        entityTable: 'calendar_events',
        entityId: `seed-${year}`,
        afterData: { year, inserted: toInsert.length },
      }).catch(() => {})

      revalidatePath('/calendar')
      revalidatePath('/admin/holidays')
      const updated = await fetchYearHolidays(year)
      return NextResponse.json({
        success: true,
        inserted: toInsert.length,
        holidays: updated,
      })
    }

    if (action === 'send_annual_email') {
      const year = Number(body.year)
      if (!Number.isInteger(year) || year < 2024 || year > 2035) {
        return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
      }
      const testEmail = typeof body.testEmail === 'string' ? body.testEmail.trim() : ''

      const holidays = await fetchYearHolidays(year)
      if (holidays.length === 0) {
        return NextResponse.json(
          { error: `No holidays configured for ${year}. Add holidays first before emailing staff.` },
          { status: 400 }
        )
      }

      const pdfBuffer = await generateAnnualHolidayCalendarPdf({ year, holidays })
      const attachments = [
        {
          filename: `Zivic_Nexus_Holiday_Calendar_${year}.pdf`,
          content: pdfBuffer,
        },
      ]

      const portalUrl =
        process.env.PUBLIC_HR_PORTAL_URL || 'https://zivicnexus.com/company'

      let recipients: Array<{ email: string; name: string }> = []
      if (testEmail) {
        recipients = [{ email: testEmail, name: caller.displayName || 'Admin' }]
      } else {
        const { data: staff, error: staffErr } = await (supabaseAdmin as any)
          .from('user_profiles')
          .select('email, full_name, display_name')
          .eq('is_active', true)
        if (staffErr) throw new Error(staffErr.message)
        recipients = ((staff ?? []) as any[])
          .filter((s) => s?.email)
          .map((s) => ({
            email: String(s.email).trim(),
            name: String(s.display_name || s.full_name || 'Team Member').trim(),
          }))
      }

      let sent = 0
      const failed: string[] = []
      for (const r of recipients) {
        const mail = buildAnnualHolidayCalendarEmailHtml({
          year,
          employeeName: r.name,
          holidays,
          portalUrl,
        })
        const res = await sendEmail({
          to: r.email,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          attachments,
        }).catch((e) => ({ success: false, error: e?.message || 'Send failed' }))
        if (res.success) sent++
        else failed.push(r.email)
      }

      return NextResponse.json({
        success: true,
        year,
        sent,
        total: recipients.length,
        failed,
      })
    }

    // Default action: 'add' a single company holiday
    const title = String(body.title || '').trim()
    const eventDate = String(body.event_date || '').trim()
    const eventEndDate = String(body.event_end_date || '').trim() || null
    const description = String(body.description || '').trim() || null

    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      return NextResponse.json(
        { error: 'Holiday title and valid YYYY-MM-DD date are required' },
        { status: 400 }
      )
    }
    if (eventEndDate && (!/^\d{4}-\d{2}-\d{2}$/.test(eventEndDate) || eventEndDate < eventDate)) {
      return NextResponse.json(
        { error: 'End date must be on or after start date' },
        { status: 400 }
      )
    }

    const { data: created, error: createErr } = await (supabaseAdmin as any)
      .from('calendar_events')
      .insert({
        user_id: caller.userId,
        title,
        description,
        event_date: eventDate,
        event_end_date: eventEndDate,
        event_type: 'holiday',
        is_all_day: true,
        is_company_wide: true,
      })
      .select('id, title, description, event_date, event_end_date')
      .single()

    if (createErr) throw new Error(createErr.message)

    await writeAuditLog({
      actorId: caller.userId,
      actorEmail: caller.email,
      action: 'calendar_event_created',
      entityTable: 'calendar_events',
      entityId: created.id,
      afterData: { title, event_date: eventDate, event_end_date: eventEndDate, event_type: 'holiday' },
    }).catch(() => {})

    revalidatePath('/calendar')
    revalidatePath('/admin/holidays')
    return NextResponse.json({ success: true, holiday: created })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update holiday calendar' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canManageHolidays(caller.access.accessLevel)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const id = String(searchParams.get('id') || '').trim()
  if (!id) {
    return NextResponse.json({ error: 'Missing holiday id' }, { status: 400 })
  }

  const { error } = await (supabaseAdmin as any)
    .from('calendar_events')
    .delete()
    .eq('id', id)
    .eq('event_type', 'holiday')
    .eq('is_company_wide', true)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  await writeAuditLog({
    actorId: caller.userId,
    actorEmail: caller.email,
    action: 'calendar_event_deleted',
    entityTable: 'calendar_events',
    entityId: id,
  }).catch(() => {})

  revalidatePath('/calendar')
  revalidatePath('/admin/holidays')
  return NextResponse.json({ success: true })
}
