// ============================================================
// SBI Corporate Banking / YONO Business API Types
// Covers all 8 SBI APIs: Authentication, OTP, Balance Enquiry,
// Form Based Payment, File Based Payment, Status Enquiry,
// Cancel Payment, and MIS.
// ============================================================

export interface SbiConfig {
  enabled: boolean
  baseUrl: string
  clientId: string
  clientSecret: string
  corporateId: string
  debitAccount: string
  encryptionKey: string
}

export interface SbiAuthResponse {
  simulated: boolean
  accessToken: string
  expiresInSec: number
  issuedAt: string
}

export interface SbiOtpResponse {
  simulated: boolean
  otpRefId: string
  status: 'SENT' | 'VERIFIED' | 'FAILED'
  message: string
}

export interface SbiBalanceResponse {
  simulated: boolean
  debitAccount: string
  availableBalanceInr: number
  ledgerBalanceInr: number
  currency: 'INR'
  asOf: string
}

export interface SbiPaymentInstruction {
  clientRefId: string
  beneficiaryName: string
  beneficiaryAccount: string
  beneficiaryIfsc: string
  amountInr: number
  mode: 'NEFT' | 'RTGS' | 'IMPS' | 'IFT'
  narration: string
  otpRefId?: string
  otpCode?: string
}

export interface SbiPaymentResponse {
  simulated: boolean
  clientRefId: string
  sbiTxnId: string
  utrNumber: string | null
  status: 'INITIATED' | 'SUCCESS' | 'PENDING' | 'FAILED' | 'CANCELLED'
  message: string
  timestamp: string
}

export interface SbiBatchPaymentResponse {
  simulated: boolean
  batchId: string
  totalCount: number
  totalAmountInr: number
  status: 'ACCEPTED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
  items: SbiPaymentResponse[]
  timestamp: string
}

export interface SbiMisRow {
  clientRefId: string
  sbiTxnId: string
  utrNumber: string | null
  beneficiaryName: string
  amountInr: number
  status: string
  valueDate: string
}

export interface SbiMisResponse {
  simulated: boolean
  fromDate: string
  toDate: string
  rows: SbiMisRow[]
}
