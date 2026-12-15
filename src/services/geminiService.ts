import { GoogleGenAI } from '@google/genai'
import type { ExtractionResult } from '../lib/types'

const EXTRACT_MODEL = 'gemini-2.5-flash'

export interface ExtractionOutcome {
  result: ExtractionResult | null
  error: string | null
}

function buildSchema() {
  return {
    type: 'object',
    properties: {
      is_readable: { type: 'boolean' },
      confidence_score: { type: 'number' },
      vendor_name: { type: 'string', nullable: true },
      vendor_gstin: { type: 'string', nullable: true },
      invoice_number: { type: 'string', nullable: true },
      invoice_date: { type: 'string', nullable: true },
      base_amount: { type: 'number', nullable: true },
      gst_amount: { type: 'number', nullable: true },
      total_amount: { type: 'number', nullable: true },
      suggested_category: {
        type: 'string',
        nullable: true,
        enum: [
          'Housekeeping',
          'Security Services',
          'Water Tanker',
          'DG Diesel',
          'Electricity & BESCOM/TSSPDCL',
          'Repairs & Maintenance',
          'Lift & STP AMC',
          'Festival & Events',
          'Admin & Other',
        ],
      },
    },
    required: ['is_readable', 'confidence_score'],
  } as const
}

export async function extractInvoiceData(
  base64Data: string,
  mimeType: string,
): Promise<ExtractionOutcome> {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey) {
    return { result: null, error: 'Gemini API key is not configured.' }
  }
  try {
    const ai = new GoogleGenAI({ apiKey })
    const response = await ai.models.generateContent({
      model: EXTRACT_MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: { data: base64Data, mimeType },
            },
            {
              text:
                'This is a scanned vendor invoice from an Indian Residential Welfare Association. ' +
                'Extract the vendor name, vendor GSTIN, invoice number, invoice date (YYYY-MM-DD), ' +
                'base amount, GST amount, total amount, and the most fitting expense category. ' +
                'Set is_readable=false and confidence_score low if the document is handwritten, ' +
                'blurry, or the totals are not legible. Amounts must be plain numbers in INR.',
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: buildSchema(),
      },
    })

    const text = response.text ?? ''
    const parsed = JSON.parse(text) as ExtractionResult
    return { result: parsed, error: null }
  } catch (err) {
    return {
      result: null,
      error: err instanceof Error ? err.message : 'Extraction failed unexpectedly.',
    }
  }
}
