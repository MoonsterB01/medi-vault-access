import "https://deno.land/x/xhr@0.1.0/mod.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { authenticateRequest, assertOwnsPatient } from "../_shared/auth.ts";
import { z } from "npm:zod@^4.1.11";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const geminiApiKey = Deno.env.get('GEMINI_API_KEY');

const supabase = createClient(supabaseUrl, supabaseServiceKey);

const analyzeRequestSchema = z.object({
  documentId: z.string().uuid(),
  fileContent: z.string().min(1).max(28_000_000),
  contentType: z.string().min(1).max(120),
  filename: z.string().trim().min(1).max(200),
});

/**
 * @interface AnalyzeRequest
 * @description Defines the structure of the request body for the document analysis function.
 * @property {string} documentId - The ID of the document to be analyzed.
 * @property {string} fileContent - The base64-encoded content of the file.
 * @property {string} contentType - The MIME type of the file.
 * @property {string} filename - The name of the file.
 */
interface AnalyzeRequest {
  documentId: string;
  fileContent: string;
  contentType: string;
  filename: string;
}

async function extractTextFromContent(fileContent: string, contentType: string, filename: string): Promise<string> {
  console.log(`Extracting text from ${contentType} file: ${filename}`);
  
  try {
    // Handle text-based content directly
    if (contentType.includes('text/')) {
      const decoded = atob(fileContent);
      console.log(`Extracted ${decoded.length} characters from text file`);
      return decoded;
    }
    
    // For PDFs, we'll extract basic text for now
    // In production, you'd use a proper PDF parsing library
    if (contentType.includes('pdf')) {
      console.log('PDF detected - using filename and basic analysis');
      // For now, return filename and document type as searchable content
      // This allows the AI to at least categorize based on filename
      return `PDF Document: ${filename}`;
    }
    
    // For images (could be scanned documents)
    if (contentType.includes('image/')) {
      console.log('Image detected - using filename for analysis');
      return `Image Document: ${filename}`;
    }
    
    console.log(`Unsupported content type: ${contentType}`);
    return `Document: ${filename}`;
  } catch (error) {
    console.error('Error extracting text:', error);
    return `Document: ${filename}`;
  }
}

async function analyzeContentWithGemini(text: string, filename: string): Promise<{
  keywords: string[];
  categories: string[];
  confidence: number;
  entities: any;
}> {
  if (!geminiApiKey) {
    throw new Error('Gemini API key not configured');
  }

  const prompt = `You are a medical document analysis AI. Analyze this medical document and extract structured information.

DOCUMENT ANALYSIS:
Filename: ${filename}
Content: ${text}

EXTRACT THE FOLLOWING:

1. MEDICAL ENTITIES (extract specific entities if found):
   - Doctor/Physician names
   - Patient name or ID (if visible)
   - Medical conditions/diagnoses
   - Medications/prescriptions
   - Test names and results
   - Medical procedures
   - Dates (appointment, test, prescription dates)
   - Hospital/clinic names
   - Medical specialties

2. KEYWORDS (max 15 relevant medical terms):
   Focus on: conditions, procedures, medications, body parts, test types, medical specialties

3. CATEGORIES (max 3 most relevant):
   Choose from: "Lab Results", "Prescription", "Imaging Report", "Consultation Notes", "Discharge Summary", "Referral Letter", "Surgical Report", "Vaccination Record", "Insurance Document", "General Medical"

4. CONFIDENCE SCORE (0.0-1.0):
   Based on content clarity and extraction certainty

RESPOND ONLY in this exact JSON format:
{
  "entities": {
    "doctors": ["Dr. Smith", "Dr. Johnson"],
    "patient_info": ["Patient ID", "Name"],
    "conditions": ["diabetes", "hypertension"],
    "medications": ["metformin", "lisinopril"],
    "tests": ["blood glucose", "HbA1c"],
    "procedures": ["colonoscopy", "biopsy"],
    "dates": ["2024-01-15", "2024-02-20"],
    "facilities": ["General Hospital", "City Clinic"],
    "specialties": ["cardiology", "endocrinology"]
  },
  "keywords": ["diabetes", "blood test", "prescription", "cardiology"],
  "categories": ["Lab Results", "Prescription"],
  "confidence": 0.85
}

If content is limited (filename only), infer likely categories and keywords based on filename patterns and medical document types.`;

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1/models/gemini-1.5-flash:generateContent?key=${geminiApiKey}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: prompt
          }]
        }],
        generationConfig: {
          temperature: 0.3,
          topK: 40,
          topP: 0.95,
          maxOutputTokens: 1024,
        }
      }),
    });

    const data = await response.json();
    
    if (!response.ok) {
      console.error('Gemini API error:', data);
      throw new Error(`Gemini API error: ${data.error?.message || 'Unknown error'}`);
    }

    const generatedText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!generatedText) {
      throw new Error('No content generated by Gemini');
    }

    // Parse the JSON response
    const jsonMatch = generatedText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Could not parse JSON from Gemini response');
    }

    const analysis = JSON.parse(jsonMatch[0]);
    
    return {
      keywords: Array.isArray(analysis.keywords) ? analysis.keywords.slice(0, 15) : [],
      categories: Array.isArray(analysis.categories) ? analysis.categories.slice(0, 5) : [],
      confidence: typeof analysis.confidence === 'number' ? analysis.confidence : 0.7,
      entities: analysis.entities || {},
    };

  } catch (error) {
    console.error('Error analyzing content with Gemini:', error);
    
    // Fallback to basic keyword extraction
    const words = text.toLowerCase().split(/\W+/);
    const medicalKeywords = words.filter(word => 
      word.length > 3 && 
      (word.includes('med') || word.includes('lab') || word.includes('test') || 
       word.includes('result') || word.includes('patient') || word.includes('doctor'))
    ).slice(0, 10);
    
    return {
      keywords: medicalKeywords,
      categories: ['General Medical'],
      confidence: 0.3,
      entities: {},
    };
  }
}

/**
 * @function serve
 * @description A Supabase Edge Function that analyzes the content of a document using the Gemini API.
 * @param {Request} req - The incoming HTTP request.
 * @returns {Response} - A JSON response with the analysis results or an error message.
 */
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const caller = await authenticateRequest(req);
    if (!caller || caller.isServiceRole || !caller.userId) {
      return new Response(JSON.stringify({ error: 'A signed-in patient is required', success: false }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const parsedRequest = analyzeRequestSchema.safeParse(await req.json());
    if (!parsedRequest.success) {
      return new Response(JSON.stringify({ error: 'Invalid document analysis request', success: false }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const { documentId, fileContent, contentType, filename } = parsedRequest.data;

    const { data: document, error: documentError } = await supabase
      .from('documents')
      .select('patient_id')
      .eq('id', documentId)
      .maybeSingle();
    if (documentError) throw new Error('Could not verify document ownership');
    if (!document) {
      return new Response(JSON.stringify({ error: 'Document not found', success: false }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!(await assertOwnsPatient(supabase, caller, document.patient_id))) {
      return new Response(JSON.stringify({ error: 'Not authorized for this document', success: false }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    console.log(`Analyzing document ${documentId} with type ${contentType}, filename: ${filename}`);

    // Extract text content
    const extractedText = await extractTextFromContent(fileContent, contentType, filename);
    console.log(`Extracted text length: ${extractedText.length}`);
    
    // Analyze content with Gemini
    const analysis = await analyzeContentWithGemini(extractedText, filename);
    console.log(`Analysis completed with ${analysis.keywords.length} keywords and confidence ${analysis.confidence}`);
    
    // Update document with extracted content and analysis
    const { error: updateError } = await supabase
      .from('documents')
      .update({
        extracted_text: extractedText,
        content_keywords: analysis.keywords,
        auto_categories: analysis.categories,
        content_confidence: analysis.confidence,
        extracted_entities: analysis.entities,
        medical_specialties: analysis.entities.specialties || [],
        extracted_dates: analysis.entities.dates || [],
        extraction_metadata: {
          extraction_method: 'gemini-1.5-flash',
          extraction_timestamp: new Date().toISOString(),
          content_type: contentType,
          filename: filename,
        },
      })
      .eq('id', documentId);

    if (updateError) {
      throw new Error(`Failed to update document: ${updateError.message}`);
    }

    // Insert keywords with entity types into document_keywords table
    if (analysis.keywords.length > 0) {
      const keywordInserts: any[] = [];
      
      // Add general keywords
      analysis.keywords.forEach(keyword => {
        keywordInserts.push({
          document_id: documentId,
          keyword,
          keyword_type: 'general',
          confidence: analysis.confidence,
        });
      });

      // Add entity-specific keywords with types
      if (analysis.entities) {
        Object.entries(analysis.entities).forEach(([entityType, entities]: [string, any]) => {
          if (Array.isArray(entities)) {
            entities.forEach(entity => {
              keywordInserts.push({
                document_id: documentId,
                keyword: entity,
                keyword_type: entityType,
                entity_category: entityType,
                confidence: analysis.confidence,
              });
            });
          }
        });
      }

      const { error: keywordError } = await supabase
        .from('document_keywords')
        .insert(keywordInserts);

      if (keywordError) {
        console.error('Failed to insert keywords:', keywordError);
      }
    }

    console.log(`Successfully analyzed document ${documentId}`);

    return new Response(JSON.stringify({
      success: true,
      extractedText: extractedText.substring(0, 500), // First 500 chars for preview
      keywords: analysis.keywords,
      categories: analysis.categories,
      confidence: analysis.confidence,
      entities: analysis.entities,
      entitiesCount: Object.keys(analysis.entities).reduce((count, key) => {
        return count + (Array.isArray(analysis.entities[key]) ? analysis.entities[key].length : 0);
      }, 0),
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error: any) {
    console.error('Error in analyze-document-content function:', error);
    return new Response(JSON.stringify({ 
      error: error?.message || 'Unknown error',
      success: false 
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});