import { NextResponse, type NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getSupabase2Admin } from '@/lib/supabase/admin2'
import { checkWfhClockInBlock } from '@/lib/actions/attendance'
import { getServerAccessContext, listAllStaffAccessMap } from '@/lib/rbac-server'
import {
  canBypassClockInVerification,
  getMissingOnboardingCertificates,
  isFounderEmail,
} from '@/lib/rbac'
import { getOnboardingAddressApprovalFromD1 } from '@/lib/it-assets-d1'
import { getMongoDb } from '@/lib/mongodb'
import { getIstDateString } from '@/lib/payroll'
import { loadAllHierarchyNodes } from '@/lib/hierarchy-server'
import { addUtcDays } from '@/lib/absconding-engine'
import {
  evaluateManagerClockInGate,
  isSubjectToDailyTaskRules,
} from '@/lib/efficiency-engine'
import type { SubTaskDoc } from '@/app/api/subtasks/route'

export const dynamic = 'force-dynamic'

const FACE_MATCH_THRESHOLD = 0.55

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i]
    sum += diff * diff
  }
  return Math.sqrt(sum)
}

export async function POST(request: NextRequest) {
  const caller = await getServerAccessContext()
  if (!caller) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const today = new Date().toISOString().split('T')[0]
  const wfhBlock = await checkWfhClockInBlock(caller.userId, today)
  if (wfhBlock) {
    return NextResponse.json({ error: wfhBlock }, { status: 400 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    lat?: number
    lng?: number
    face_descriptor?: number[]
    direct?: boolean
  }

  const isFounder = caller.access.accessLevel === 'founder'
  const canBypassFaceAndGps = canBypassClockInVerification(caller.access.accessLevel)

  const sb2 = getSupabase2Admin()
  if (!sb2 && !isFounder) {
    return NextResponse.json({ error: 'Supabase 2 is not configured.' }, { status: 500 })
  }

  let profile: any = null
  if (sb2) {
    const { data: profData, error: profErr } = await sb2
      .from('employee_onboarding_profiles')
      .select('work_address, work_lat, work_lng, allowed_radius_m, face_descriptor, terms_accepted, documents')
      .eq('user_id', caller.userId)
      .maybeSingle()

    if (profErr && !isFounder) {
      return NextResponse.json({ error: profErr.message }, { status: 500 })
    }
    profile = profData
  }

  // Mandatory certificate check for ALL users EXCEPT Founder / Super Admin
  const missingCerts = getMissingOnboardingCertificates(
    profile?.documents,
    caller.access.accessLevel
  )
  if (missingCerts.length > 0) {
    return NextResponse.json(
      {
        error: `Please upload all required certificates (${missingCerts.join(', ')}) before clocking in.`,
        needsCertificates: true,
        missingCertificates: missingCerts,
      },
      { status: 403 }
    )
  }

  // Mandatory Reporting Manager & Manager Work-Address Approval gate for ALL non-Founder staff
  if (!isFounder) {
    const [{ data: mgrLink }, addressApproval] = await Promise.all([
      supabaseAdmin
        .from('user_approvers')
        .select('approver_id')
        .eq('user_id', caller.userId)
        .limit(1)
        .maybeSingle(),
      getOnboardingAddressApprovalFromD1(caller.userId).catch(() => null),
    ])

    if (!mgrLink?.approver_id) {
      return NextResponse.json(
        {
          error:
            'A Reporting Manager must be assigned by HR before you can mark attendance.',
          needsManagerAssignment: true,
        },
        { status: 403 }
      )
    }

    if (addressApproval && addressApproval.status !== 'approved') {
      return NextResponse.json(
        {
          error:
            addressApproval.status === 'rejected'
              ? `Your onboarding work address was rejected (${addressApproval.rejection_reason || 'please update it in Onboarding'}). Attendance cannot be marked until approved by your Manager.`
              : 'Your onboarding work address is awaiting Manager approval. You cannot mark attendance until your Reporting Manager approves your work address.',
          needsAddressApproval: true,
        },
        { status: 403 }
      )
    }

    // Manager Clock-In Gate: Manager cannot clock in if any IC / L1 / L2 direct reportee
    // has unreviewed planned daily tasks or unverified daily task completions on attended past days.
    const { data: directReportRows } = await supabaseAdmin
      .from('user_approvers')
      .select('user_id')
      .eq('approver_id', caller.userId)

    const rawReporteeIds = ((directReportRows ?? []) as Array<{ user_id: string }>).map(
      (r) => r.user_id
    )
    if (rawReporteeIds.length > 0) {
      const [hierarchyState, staffAccess] = await Promise.all([
        loadAllHierarchyNodes(),
        listAllStaffAccessMap(),
      ])
      const eligibleReportees = rawReporteeIds.filter((uid) => {
        const node = hierarchyState.nodesByUser.get(uid)
        const prof = hierarchyState.profilesByUser.get(uid)
        const acc = staffAccess.accessByUserId.get(uid)?.accessLevel ?? 'employee'
        if (!prof?.is_active) return false
        return isSubjectToDailyTaskRules({
          hierarchyLevel: node?.hierarchyLevel ?? 0,
          accessLevel: acc,
          isFounder: isFounderEmail(prof.email),
        })
      })

      if (eligibleReportees.length > 0) {
        const todayIst = getIstDateString()
        const yesterdayIst = addUtcDays(todayIst, -1)
        const lookback7 = addUtcDays(todayIst, -7)
        const db = await getMongoDb()

        const [{ data: repAttRows }, repSubTasks] = await Promise.all([
          supabaseAdmin
            .from('attendance')
            .select('user_id, work_date, clock_in, clock_out')
            .in('user_id', eligibleReportees)
            .gte('work_date', lookback7)
            .lt('work_date', todayIst),
          db
            .collection<SubTaskDoc>('hr_sub_tasks')
            .find(
              {
                user_id: { $in: eligibleReportees },
                target_date: { $gte: lookback7 },
              },
              { projection: { _id: 0 } }
            )
            .toArray(),
        ])

        const attendedUserDates = new Set<string>()
        for (const r of (repAttRows ?? []) as Array<{
          user_id: string
          work_date: string
          clock_in: string | null
          clock_out: string | null
        }>) {
          if (r.clock_in && r.clock_out) {
            attendedUserDates.add(`${r.user_id}::${r.work_date}`)
          }
        }

        const unapprovedReporteeTasks: Array<{
          employeeName: string
          targetDate: string
          reason: 'pending_plan_approval' | 'pending_completion_verification'
        }> = []

        for (const t of repSubTasks) {
          const prof = hierarchyState.profilesByUser.get(t.user_id)
          const empName = prof
            ? prof.display_name || prof.full_name || prof.email
            : t.user_name || 'Employee'
          const tDate = t.target_date || t.created_at.slice(0, 10)
          const planStatus = t.plan_approval_status || 'pending'

          if (planStatus === 'pending' && tDate >= yesterdayIst) {
            unapprovedReporteeTasks.push({
              employeeName: empName,
              targetDate: tDate,
              reason: 'pending_plan_approval',
            })
          } else if (
            tDate < todayIst &&
            planStatus === 'approved' &&
            (t.completion_verified === null || t.completion_verified === undefined) &&
            attendedUserDates.has(`${t.user_id}::${tDate}`)
          ) {
            unapprovedReporteeTasks.push({
              employeeName: empName,
              targetDate: tDate,
              reason: 'pending_completion_verification',
            })
          }
        }

        const mgrGate = evaluateManagerClockInGate({
          isFounder,
          accessLevel: caller.access.accessLevel,
          unapprovedReporteeTasks,
        })
        if (!mgrGate.allowed) {
          return NextResponse.json(
            {
              error: mgrGate.reason,
              needsTeamTaskReview: true,
            },
            { status: 403 }
          )
        }
      }
    }
  }

  // Privileged tiers (Founder, Portal Admin, Director, HR Admin) clock in directly without photo or GPS
  if (canBypassFaceAndGps) {
    const nowIso = new Date().toISOString()
    const { error: attErr } = await (supabaseAdmin as any)
      .from('attendance')
      .upsert(
        {
          user_id: caller.userId,
          work_date: today,
          clock_in: nowIso,
          status: 'present',
          notes: `Direct clock-in (${caller.access.tier.label})`,
        },
        { onConflict: 'user_id,work_date' }
      )

    if (attErr) {
      return NextResponse.json({ error: attErr.message }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      clockIn: nowIso,
      direct: true,
    })
  }

  const lat = Number(body.lat)
  const lng = Number(body.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json(
      { error: 'Live GPS location is required to clock in. Please allow Location access.' },
      { status: 400 }
    )
  }

  if (!Array.isArray(body.face_descriptor) || body.face_descriptor.length !== 128) {
    return NextResponse.json(
      { error: 'Live Face ID verification is required to clock in.' },
      { status: 400 }
    )
  }

  if (!profile || !profile.terms_accepted || !Array.isArray(profile.face_descriptor)) {
    return NextResponse.json(
      {
        error:
          'You must complete your Employee Registration (Work Address + Face ID) before clocking in.',
        needsOnboarding: true,
      },
      { status: 403 }
    )
  }

  // 1. Verify Work Location GPS Geofence
  const allowedRadiusM = Number(profile.allowed_radius_m) || 500
  const distanceM = haversineMeters(lat, lng, Number(profile.work_lat), Number(profile.work_lng))

  if (distanceM > allowedRadiusM) {
    const distLabel =
      distanceM >= 1000 ? `${(distanceM / 1000).toFixed(2)} km` : `${distanceM} m`
    return NextResponse.json(
      {
        error: `Location mismatch: You are ${distLabel} away from your registered work location (allowed: ${allowedRadiusM} m). Clock-in is only allowed at your registered work address.`,
        reason: 'location_mismatch',
        distanceM,
        allowedRadiusM,
      },
      { status: 403 }
    )
  }

  // 2. Verify Face ID Match
  const storedDescriptor = (profile.face_descriptor as number[]).map(Number)
  const liveDescriptor = body.face_descriptor.map(Number)
  const faceDistance = Math.round(euclideanDistance(storedDescriptor, liveDescriptor) * 1000) / 1000

  if (faceDistance > FACE_MATCH_THRESHOLD) {
    return NextResponse.json(
      {
        error: `Face ID mismatch (score ${faceDistance.toFixed(2)} > ${FACE_MATCH_THRESHOLD}). Your live photo does not match your registered Face ID. Please face the camera in good lighting and try again.`,
        reason: 'face_mismatch',
        faceDistance,
      },
      { status: 403 }
    )
  }

  // 3. BOTH Location & Face ID matched -> Mark Attendance!
  const nowIso = new Date().toISOString()
  let { error: attErr } = await (supabaseAdmin as any)
    .from('attendance')
    .upsert(
      {
        user_id: caller.userId,
        work_date: today,
        clock_in: nowIso,
        status: 'present',
        clock_in_lat: lat,
        clock_in_lng: lng,
        clock_in_distance_m: distanceM,
        face_match_distance: faceDistance,
        face_verified: true,
      },
      { onConflict: 'user_id,work_date' }
    )

  // Graceful fallback if optional audit columns haven't been added to attendance yet
  if (attErr && String(attErr.message || '').includes('column')) {
    const retry = await (supabaseAdmin as any)
      .from('attendance')
      .upsert(
        {
          user_id: caller.userId,
          work_date: today,
          clock_in: nowIso,
          status: 'present',
          notes: `Face ID & GPS Verified (${distanceM}m, score ${faceDistance.toFixed(2)})`,
        },
        { onConflict: 'user_id,work_date' }
      )
    attErr = retry.error
  }

  if (attErr) {
    return NextResponse.json({ error: attErr.message }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    clockIn: nowIso,
    distanceM,
    allowedRadiusM,
    faceDistance,
  })
}
