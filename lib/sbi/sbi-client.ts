// ============================================================
// Plug-and-Play SBI Corporate Banking API Adapter
// - Set SBI_ENABLE=1 + SBI_* env vars to go live instantly.
// - When SBI_ENABLE != 1, runs in deterministic Dry-Run Mode
//   so HR can test the entire approval & payout flow safely.
// ============================================================

import { randomUUID } from 'node:crypto'
import type {
  SbiAuthResponse,
  SbiBalanceResponse,
  SbiBatchPaymentResponse,
  SbiConfig,
  SbiMisResponse,
  SbiOtpResponse,
  SbiPaymentInstruction,
  SbiPaymentResponse,
} from './types'

export function getSbiConfig(): SbiConfig {
  return {
    enabled: process.env.SBI_ENABLE?.trim() === '1',
    baseUrl: (process.env.SBI_BASE_URL || 'https://api.sbi.co.in/corporate/v1').replace(/\/+$/, ''),
    clientId: process.env.SBI_CLIENT_ID?.trim() || '',
    clientSecret: process.env.SBI_CLIENT_SECRET?.trim() || '',
    corporateId: process.env.SBI_CORPORATE_ID?.trim() || '',
    debitAccount: process.env.SBI_DEBIT_ACCOUNT?.trim() || '',
    encryptionKey: process.env.SBI_ENCRYPTION_KEY?.trim() || '',
  }
}

async function sbiFetch<T>(path: string, body: Record<string, unknown>, accessToken?: string): Promise<T> {
  const cfg = getSbiConfig()
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Corporate-Id': cfg.corporateId,
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  })
  const data = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string }
  if (!res.ok) {
    throw new Error(data.message || data.error || `SBI API error (${res.status}) on ${path}`)
  }
  return data
}

/** 1. Authentication API */
export async function sbiAuthenticate(): Promise<SbiAuthResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    return {
      simulated: true,
      accessToken: `sim_sbi_tok_${randomUUID().slice(0, 12)}`,
      expiresInSec: 900,
      issuedAt: new Date().toISOString(),
    }
  }
  return sbiFetch<SbiAuthResponse>('/auth/token', {
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    corporate_id: cfg.corporateId,
  })
}

/** 2. OTP API (Request or Verify) */
export async function sbiOtp(params: {
  action: 'request' | 'verify'
  purpose: string
  otpRefId?: string
  otpCode?: string
}): Promise<SbiOtpResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    return {
      simulated: true,
      otpRefId: params.otpRefId || `SIMOTP${Date.now()}`,
      status: params.action === 'verify' ? 'VERIFIED' : 'SENT',
      message:
        params.action === 'verify'
          ? 'Simulated OTP verified (SBI_ENABLE=0).'
          : 'Simulated OTP sent (SBI_ENABLE=0).',
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiOtpResponse>('/general/otp', params, auth.accessToken)
}

/** 3. Balance Enquiry API */
export async function sbiBalanceEnquiry(): Promise<SbiBalanceResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    return {
      simulated: true,
      debitAccount: cfg.debitAccount || 'XXXXXXXX1234 (SIMULATED)',
      availableBalanceInr: 2500000,
      ledgerBalanceInr: 2500000,
      currency: 'INR',
      asOf: new Date().toISOString(),
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiBalanceResponse>(
    '/payments/balance-enquiry',
    { debitAccount: cfg.debitAccount },
    auth.accessToken
  )
}

/** 4. Form Based Payment API (Single Employee Payout) */
export async function sbiFormBasedPayment(
  instruction: SbiPaymentInstruction
): Promise<SbiPaymentResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    const id = randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()
    return {
      simulated: true,
      clientRefId: instruction.clientRefId,
      sbiTxnId: `SBISIM${id}`,
      utrNumber: `SBIN${new Date().toISOString().slice(0, 10).replace(/-/g, '')}${id.slice(0, 6)}`,
      status: 'SUCCESS',
      message: `Simulated ${instruction.mode} payout of Rs. ${instruction.amountInr} to ${instruction.beneficiaryName} (SBI_ENABLE=0).`,
      timestamp: new Date().toISOString(),
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiPaymentResponse>(
    '/payments/form-based',
    { debitAccount: cfg.debitAccount, ...instruction },
    auth.accessToken
  )
}

/** 5. File Based Payment API (Bulk Monthly Salary Batch) */
export async function sbiFileBasedPayment(
  batchId: string,
  instructions: SbiPaymentInstruction[]
): Promise<SbiBatchPaymentResponse> {
  const cfg = getSbiConfig()
  const totalAmountInr = instructions.reduce((sum, i) => sum + Number(i.amountInr || 0), 0)
  if (!cfg.enabled) {
    const items = await Promise.all(instructions.map((inst) => sbiFormBasedPayment(inst)))
    return {
      simulated: true,
      batchId,
      totalCount: instructions.length,
      totalAmountInr,
      status: 'COMPLETED',
      items,
      timestamp: new Date().toISOString(),
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiBatchPaymentResponse>(
    '/payments/file-based',
    {
      batchId,
      debitAccount: cfg.debitAccount,
      totalCount: instructions.length,
      totalAmountInr,
      instructions,
    },
    auth.accessToken
  )
}

/** 6. Status Enquiry API */
export async function sbiStatusEnquiry(clientRefId: string): Promise<SbiPaymentResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    return {
      simulated: true,
      clientRefId,
      sbiTxnId: `SBISIM_${clientRefId.slice(0, 8)}`,
      utrNumber: `SBIN_SIM_${clientRefId.slice(0, 8)}`,
      status: 'SUCCESS',
      message: 'Simulated payment status: SUCCESS (SBI_ENABLE=0).',
      timestamp: new Date().toISOString(),
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiPaymentResponse>('/payments/status-enquiry', { clientRefId }, auth.accessToken)
}

/** 7. Cancel Payment API */
export async function sbiCancelPayment(clientRefId: string, reason: string): Promise<SbiPaymentResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    return {
      simulated: true,
      clientRefId,
      sbiTxnId: `SBISIM_${clientRefId.slice(0, 8)}`,
      utrNumber: null,
      status: 'CANCELLED',
      message: `Simulated cancellation accepted: ${reason} (SBI_ENABLE=0).`,
      timestamp: new Date().toISOString(),
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiPaymentResponse>(
    '/payments/cancel',
    { clientRefId, reason },
    auth.accessToken
  )
}

/** 8. MIS API (Reconciliation Report) */
export async function sbiMisReport(fromDate: string, toDate: string): Promise<SbiMisResponse> {
  const cfg = getSbiConfig()
  if (!cfg.enabled) {
    return {
      simulated: true,
      fromDate,
      toDate,
      rows: [],
    }
  }
  const auth = await sbiAuthenticate()
  return sbiFetch<SbiMisResponse>(
    '/payments/mis',
    { debitAccount: cfg.debitAccount, fromDate, toDate },
    auth.accessToken
  )
}
