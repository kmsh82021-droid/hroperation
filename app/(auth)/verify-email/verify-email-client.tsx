"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useSearchParams, useRouter } from "next/navigation"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Mail, RefreshCw, Loader2, AlertCircle, CheckCircle2 } from "lucide-react"
import { verifyOtp, resendVerificationEmail } from "@/lib/actions/auth"

export default function VerifyEmailClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const urlError = searchParams.get("error")

  const [email, setEmail] = useState("")
  const [otp, setOtp] = useState("")
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(urlError)
  const [isPending, startTransition] = useTransition()

  const handleVerify = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const result = await verifyOtp(formData)
      if (result?.error) {
        setError(result.error)
      } else {
        setSuccess(true)
        setTimeout(() => {
            router.push('/login?message=Email verified. Please wait for admin approval.')
        }, 3000)
      }
    })
  }

  return (
    <Card className="w-full max-w-md rounded-2xl border-border shadow-lg">
      <CardHeader className="items-center space-y-4 pb-2">
        <img
          src="/logo.png"
          alt="StaffPortal"
          className="h-10"
        />
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-gold/10">
          <Mail className="h-8 w-8 text-brand-gold" />
        </div>
        <div className="text-center space-y-1">
          <h1 className="text-xl font-bold text-foreground">Verify your email</h1>
          <p className="text-sm text-muted-foreground">
            We&apos;ve sent a 6-digit OTP to your inbox.
            Enter it below to verify your account.
          </p>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-2">
        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
            <AlertCircle className="h-5 w-5 shrink-0 text-destructive mt-0.5" />
            <p className="text-sm text-destructive">{decodeURIComponent(error)}</p>
          </div>
        )}

        {success && (
          <div className="flex items-start gap-3 rounded-xl border border-green-500/30 bg-green-500/5 p-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600 mt-0.5" />
            <p className="text-sm text-green-700 dark:text-green-400">
              Email verified! Redirecting to login...
            </p>
          </div>
        )}

        <form onSubmit={handleVerify} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="email">Your email address</Label>
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="you@yourcompany.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl h-11"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="otp">6-Digit OTP</Label>
            <Input
              id="otp"
              name="otp"
              type="text"
              placeholder="123456"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              className="rounded-xl h-11 tracking-widest text-lg font-semibold"
              required
            />
          </div>
          <Button
            type="submit"
            className="w-full rounded-xl h-11 gap-2"
            disabled={isPending || success}
          >
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify OTP"}
          </Button>
        </form>

        <div className="text-center mt-4">
          <Link href="/login" className="text-sm text-muted-foreground hover:text-foreground">
            Back to login
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}
