"use client"

import { useEffect, useState } from "react"
import { Building2, CheckCircle2, FileText, Landmark, Save, ShieldCheck } from "lucide-react"
import { toast } from "sonner"

export function TaxRegimePanel({ month }: { month: string }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [fy, setFy] = useState("2026-27")

  const [taxRegime, setTaxRegime] = useState<"new" | "old">("new")
  const [hraRent, setHraRent] = useState(0)
  const [sec80c, setSec80c] = useState(0)
  const [sec80d, setSec80d] = useState(0)
  const [homeLoan, setHomeLoan] = useState(0)

  const [fatherSpouseName, setFatherSpouseName] = useState("")
  const [panNumber, setPanNumber] = useState("")
  const [uanNumber, setUanNumber] = useState("")
  const [esicNumber, setEsicNumber] = useState("")
  const [bankName, setBankName] = useState("")
  const [bankAccount, setBankAccount] = useState("")
  const [ifscCode, setIfscCode] = useState("")
  const [workState, setWorkState] = useState("Uttar Pradesh")

  useEffect(() => {
    let active = true
    fetch("/api/payroll/tax-regime", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return
        setFy(d.financialYear || "2026-27")
        if (d.taxDeclaration) {
          setTaxRegime(d.taxDeclaration.tax_regime === "old" ? "old" : "new")
          setHraRent(Number(d.taxDeclaration.hra_rent_annual_inr) || 0)
          setSec80c(Number(d.taxDeclaration.sec_80c_inr) || 0)
          setSec80d(Number(d.taxDeclaration.sec_80d_inr) || 0)
          setHomeLoan(Number(d.taxDeclaration.home_loan_interest_inr) || 0)
        }
        if (d.profile) {
          setFatherSpouseName(d.profile.father_spouse_name || "")
          setPanNumber(d.profile.pan_number || "")
          setUanNumber(d.profile.uan_number || "")
          setEsicNumber(d.profile.esic_ip_number || "")
          setBankName(d.profile.bank_name || "")
          setBankAccount(d.profile.bank_account_number || "")
          setIfscCode(d.profile.ifsc_code || "")
          setWorkState(d.profile.work_state || "Uttar Pradesh")
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch("/api/payroll/tax-regime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          financial_year: fy,
          tax_regime: taxRegime,
          hra_rent_annual_inr: hraRent,
          sec_80c_inr: sec80c,
          sec_80d_inr: sec80d,
          home_loan_interest_inr: homeLoan,
          father_spouse_name: fatherSpouseName,
          pan_number: panNumber,
          uan_number: uanNumber,
          esic_ip_number: esicNumber,
          bank_name: bankName,
          bank_account_number: bankAccount,
          ifsc_code: ifscCode,
          work_state: workState,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Could not save statutory & tax details.")
        return
      }
      toast.success(`Saved Tax Regime (${taxRegime.toUpperCase()}) & UP Form-IX Payslip details ✓`)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return null

  return (
    <form
      onSubmit={handleSave}
      className="rounded-2xl border border-border bg-card p-5 space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <Landmark className="h-4 w-4 text-orange-500" />
            Tax Regime Selection (TY {fy} — Income-tax Act §392) &amp; Statutory Bank Details
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Used for monthly TDS, UP Form-IX Payslip PDF generation, and SBI salary disbursement. PAN &amp; Bank A/c are masked on PDFs per DPDP Act 2023.
          </p>
        </div>
        <a
          href={`/api/payroll/payslip?month=${encodeURIComponent(month)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-bold text-white shrink-0 w-fit"
        >
          <FileText className="h-3.5 w-3.5" />
          Download Payslip PDF ({month})
        </a>
      </div>

      {/* Tax Regime Selector */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setTaxRegime("new")}
          className={`rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
            taxRegime === "new"
              ? "border-orange-500 bg-orange-500/10"
              : "border-border bg-background hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-foreground">
              New Tax Regime (Default — Recommended)
            </span>
            {taxRegime === "new" && <CheckCircle2 className="h-4 w-4 text-orange-500" />}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">
            ₹75,000 standard deduction + §87A rebate up to ₹12L taxable income (<strong>₹0 TDS up to ₹12,75,000/yr</strong>). No investment proofs needed.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setTaxRegime("old")}
          className={`rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
            taxRegime === "old"
              ? "border-orange-500 bg-orange-500/10"
              : "border-border bg-background hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-foreground">
              Old Tax Regime (Opt-In with Form 124 / 12BB Proofs)
            </span>
            {taxRegime === "old" && <CheckCircle2 className="h-4 w-4 text-orange-500" />}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">
            ₹50,000 standard deduction + HRA, Sec 80C (max ₹1.5L), 80D, and Home Loan Interest exemptions.
          </p>
        </button>
      </div>

      {taxRegime === "old" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-xl border border-orange-500/25 bg-orange-500/5 p-3.5">
          <div>
            <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
              Annual HRA Exemption (₹)
            </label>
            <input
              type="number"
              min={0}
              value={hraRent}
              onChange={(e) => setHraRent(Number(e.target.value) || 0)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
              Sec 80C (Max ₹1.5L)
            </label>
            <input
              type="number"
              min={0}
              max={150000}
              value={sec80c}
              onChange={(e) => setSec80c(Number(e.target.value) || 0)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
              Sec 80D Medical (₹)
            </label>
            <input
              type="number"
              min={0}
              value={sec80d}
              onChange={(e) => setSec80d(Number(e.target.value) || 0)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
              Home Loan Int. (Max ₹2L)
            </label>
            <input
              type="number"
              min={0}
              max={200000}
              value={homeLoan}
              onChange={(e) => setHomeLoan(Number(e.target.value) || 0)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>
      )}

      {/* Statutory & Bank Fields for UP Form-IX Payslip & SBI Payouts */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Father&apos;s / Spouse&apos;s Name (Form-IX)
          </label>
          <input
            type="text"
            value={fatherSpouseName}
            onChange={(e) => setFatherSpouseName(e.target.value)}
            placeholder="Required for UP Form-IX"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            PAN Number
          </label>
          <input
            type="text"
            value={panNumber}
            onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
            placeholder="ABCDE1234F"
            maxLength={10}
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs uppercase"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            EPF UAN (12-digit, if any)
          </label>
          <input
            type="text"
            value={uanNumber}
            onChange={(e) => setUanNumber(e.target.value)}
            placeholder="Optional"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            ESIC IP No. (if any)
          </label>
          <input
            type="text"
            value={esicNumber}
            onChange={(e) => setEsicNumber(e.target.value)}
            placeholder="Optional"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Bank Name
          </label>
          <input
            type="text"
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="e.g. State Bank of India"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Bank Account Number
          </label>
          <input
            type="text"
            value={bankAccount}
            onChange={(e) => setBankAccount(e.target.value)}
            placeholder="Salary account number"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            IFSC Code
          </label>
          <input
            type="text"
            value={ifscCode}
            onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
            placeholder="SBIN0001234"
            maxLength={11}
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs uppercase"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Work State (PT = ₹0 in UP)
          </label>
          <input
            type="text"
            value={workState}
            onChange={(e) => setWorkState(e.target.value)}
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-border">
        <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
          EPF = ₹0 while company headcount &lt; 20 · UP Professional Tax = ₹0
        </span>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving..." : "Save Tax & Bank Details"}
        </button>
      </div>
    </form>
  )
}
