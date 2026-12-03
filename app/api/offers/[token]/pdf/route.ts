import { NextResponse, type NextRequest } from 'next/server'
import { getOfferByToken } from '@/lib/offers-d1'
import { generateOfferLetterPdf } from '@/lib/offer-letter-pdf'

export const dynamic = 'force-dynamic'

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params
  if (!token) {
    return NextResponse.json({ error: 'Missing offer token' }, { status: 400 })
  }

  try {
    const offer = await getOfferByToken(token)
    if (!offer) {
      return NextResponse.json({ error: 'Offer not found' }, { status: 404 })
    }

    const pdfBuffer = await generateOfferLetterPdf(offer)
    const safeName = (offer.candidate_name || 'Candidate')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40)
    const prefix =
      offer.status === 'accepted'
        ? 'Zivic_Nexus_Signed_Offer_Letter'
        : 'Zivic_Nexus_Offer_Letter'
    const filename = `${prefix}_${safeName}.pdf`
    const download = request.nextUrl.searchParams.get('download') === '1'

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err: any) {
    console.error('[Offer PDF] Generation failed:', err)
    return NextResponse.json(
      { error: err?.message || 'Could not generate offer letter PDF' },
      { status: 500 }
    )
  }
}
