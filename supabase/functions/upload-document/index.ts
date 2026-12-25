import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.53.0";
import {
  createRequestId,
  logRequest,
  logResponse,
  logAuthDiagnostics,
  corsHeaders,
  parseRequestBody,
  logDbQuery,
  logStorageOperation,
  createErrorResponse
} from "../_shared/diagnostics.ts";
import { authenticateRequest, assertPatientPermission } from "../_shared/auth.ts";
import { validateUpload } from "./validate-upload.ts";

interface UploadRequest {
  file: {
    name: string;
    content: string;
    type: string;
    size: number;
  };
  documentType?: string;
  description?: string;
  tags?: string[];
  ocrResult?: any;
  aiVisionResult?: any;
  fileHash?: string;
  patientId?: string;
}

const handler = async (req: Request): Promise<Response> => {
  const requestId = createRequestId();
  const origin = req.headers.get('origin');
  let quotaReservation: { client: any; userId: string; reservationId: string } | null = null;
  const releaseQuotaReservation = async () => {
    if (!quotaReservation) return;
    const activeReservation = quotaReservation;
    quotaReservation = null;
    const { error } = await activeReservation.client.rpc('release_document_upload', {
      p_user_id: activeReservation.userId,
      p_reservation_id: activeReservation.reservationId,
    });
    if (error) {
      quotaReservation = activeReservation;
      console.error('Could not release upload quota reservation');
    }
  };
  
  logRequest(requestId, req);
  
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  try {
    logAuthDiagnostics(requestId, req);
    
    const caller = await authenticateRequest(req);
    if (!caller?.userId) {
      return createErrorResponse(requestId, 401, 'authentication_required', 'A valid signed-in session is required.', origin);
    }
    const user = { id: caller.userId };

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    let uploadData: UploadRequest;
    try {
      uploadData = await parseRequestBody(req, requestId);
    } catch (err: any) {
      return createErrorResponse(requestId, 400, 'invalid_request_body', err.message, origin);
    }

    const { file, ocrResult, aiVisionResult, fileHash: claimedHash, patientId } = uploadData ?? {};
    const validation = await validateUpload(file, claimedHash);
    if (validation.ok === false) {
      return createErrorResponse(requestId, validation.status, validation.code, validation.message, origin);
    }
    let fileBuffer = validation.bytes;
    const fileHash = validation.hash;
    file.type = validation.type;
    const documentType = uploadData.documentType || 'other';

    console.log(JSON.stringify({ requestId, userId: user.id, step: 'fetching_patient_record' }));

    const targetPatientId = patientId;
    const { data: patients, error: patientError } = targetPatientId
      ? await supabase.from('patients').select('id, name, shareable_id').eq('id', targetPatientId).limit(1)
      : await supabase.from('patients').select('id, name, shareable_id').eq('created_by', user.id).limit(1);
    
    logDbQuery(requestId, 'patients', 'select_by_created_by', patientError, patients?.length);
    
    if (patientError) {
      return createErrorResponse(requestId, 500, 'database_error', 'Failed to fetch patient record', origin);
    }
    
    if (!patients || patients.length === 0) {
      return createErrorResponse(requestId, 404, 'no_patient_record', 'No patient record found. Please contact support.', origin);
    }

    const patient = patients[0];
    if (!(await assertPatientPermission(supabase, caller, patient.id, 'upload'))) {
      return createErrorResponse(requestId, 403, 'upload_not_allowed', 'You do not have upload permission for this patient.', origin);
    }
    console.log(JSON.stringify({ requestId, patientId: patient.id, patientName: patient.name, step: 'patient_found' }));

    if (fileHash) {
      const { data: isBlocked, error: hashError } = await supabase.rpc('is_file_blocked', { hash_input: fileHash });
      logDbQuery(requestId, 'blocked_files', 'rpc_is_file_blocked', hashError, isBlocked ? 1 : 0);
      if (hashError) {
        return createErrorResponse(requestId, 503, 'file_check_unavailable', 'Could not check this file. Please try again.', origin);
      }
      if (isBlocked) {
        return createErrorResponse(requestId, 403, 'file_blocked', 'File has been blocked', origin);
      }
    }

    const reservationId = crypto.randomUUID();
    const { data: quotaReserved, error: quotaError } = await supabase.rpc('reserve_document_upload', {
      p_user_id: user.id,
      p_reservation_id: reservationId,
    });
    if (quotaError) {
      return createErrorResponse(requestId, 503, 'upload_quota_unavailable', 'Could not verify your plan limit. Please try again.', origin);
    }
    if (quotaReserved !== true) {
      return createErrorResponse(requestId, 403, 'upload_limit_reached', "You've reached the upload limit for your plan. Upgrade your plan to add more reports.", origin);
    }
    quotaReservation = { client: supabase, userId: user.id, reservationId };

    let extractedText = '';
    let analysisResult: any = null;

    // Check if AI Vision result was provided (new flow)
    if (aiVisionResult) {
      console.log(JSON.stringify({ requestId, step: 'using_ai_vision_result' }));
      extractedText = aiVisionResult.extractedText || '';
      
      // Transform AI Vision result to analysis format
      analysisResult = {
        confidence: aiVisionResult.confidence || 0.8,
        keywords: [],
        categories: aiVisionResult.categories || [],
        entities: aiVisionResult.medicalEntities || {},
        summary: `AI analyzed document with ${aiVisionResult.categories?.length || 0} categories detected`,
        specialties: [],
        medicalKeywordCount: 0,
        patientInfo: aiVisionResult.patientInfo || {},
        criticalAlerts: aiVisionResult.criticalAlerts || []
      };
      
      // Extract keywords from medical entities
      if (aiVisionResult.medicalEntities) {
        const keywords = new Set<string>();
        Object.values(aiVisionResult.medicalEntities).forEach((entityArray: any) => {
          if (Array.isArray(entityArray)) {
            entityArray.forEach((item: any) => {
              if (typeof item === 'string') {
                keywords.add(item);
              } else if (item?.name) {
                keywords.add(item.name);
              } else if (item?.test) {
                keywords.add(item.test);
              }
            });
          }
        });
        analysisResult.keywords = Array.from(keywords);
        analysisResult.medicalKeywordCount = keywords.size;
      }
      
      console.log(JSON.stringify({ 
        requestId, 
        step: 'ai_vision_transformed',
        textLength: extractedText.length,
        keywordCount: analysisResult.keywords.length,
        categories: analysisResult.categories
      }));
    } else {
      // Fallback to old flow for backward compatibility
      const MAX_PDF_SIZE_FOR_EXTRACTION = 10 * 1024 * 1024;
      
      if (file.type === 'application/pdf' && (!ocrResult || !ocrResult.text)) {
        if (file.size <= MAX_PDF_SIZE_FOR_EXTRACTION) {
          try {
            console.log(JSON.stringify({ requestId, step: 'pdf_extraction_start', fileSize: file.size }));
            const extractionResponse = await supabase.functions.invoke('pdf-text-extractor', {
              body: { fileContent: file.content, fileName: file.name }
            });
            
            if (extractionResponse.error) {
              console.error(JSON.stringify({ requestId, step: 'pdf_extraction_error', error: extractionResponse.error }));
            } else if (extractionResponse.data?.extractedText) {
              extractedText = extractionResponse.data.extractedText;
              console.log(JSON.stringify({ requestId, step: 'pdf_extraction_success', textLength: extractedText.length }));
            }
          } catch (extractError: any) {
            console.error(JSON.stringify({ requestId, step: 'pdf_extraction_exception', error: extractError.message }));
          }
        } else {
          console.log(JSON.stringify({ requestId, step: 'pdf_extraction_skipped', reason: 'file_too_large', fileSize: file.size }));
        }
      } else if (ocrResult?.text) {
        extractedText = ocrResult.text;
        console.log(JSON.stringify({ requestId, step: 'using_ocr_text', textLength: extractedText.length }));
      }

      // Run AI analysis on extracted text
      if (extractedText && extractedText.length > 50) {
        try {
          console.log(JSON.stringify({ requestId, step: 'ai_analysis_start', textLength: extractedText.length }));
          const analysisResponse = await supabase.functions.invoke('enhanced-document-analyze', {
            body: { 
              documentId: 'temp-analysis',
              contentType: file.type,
              filename: file.name,
              ocrResult: {
                text: extractedText,
                confidence: 0.8,
                textDensityScore: extractedText.split(/\s+/).length,
                medicalKeywordCount: 0,
                detectedKeywords: [],
                verificationStatus: 'pending',
                formatSupported: true,
                processingNotes: 'Extracted from upload',
                structuralCues: {}
              }
            }
          });
          
          if (analysisResponse.error) {
            console.error(JSON.stringify({ requestId, step: 'ai_analysis_error', error: analysisResponse.error }));
          } else if (analysisResponse.data) {
            analysisResult = analysisResponse.data;
            console.log(JSON.stringify({ requestId, step: 'ai_analysis_success' }));
          }
        } catch (analysisError: any) {
          console.error(JSON.stringify({ requestId, step: 'ai_analysis_exception', error: analysisError.message }));
        }
      }
    }

    // The validated bytes and server-computed hash are used for storage.
    const filePath = `${patient.id}/${crypto.randomUUID()}-${file.name}`;
    console.log(JSON.stringify({ requestId, step: 'uploading_to_storage', filePath }));

    const { data: uploadResult, error: uploadError } = await supabase.storage
      .from('medical-documents')
      .upload(filePath, fileBuffer, {
        contentType: file.type,
        upsert: false,
      });

    logStorageOperation(requestId, 'medical-documents', 'upload', filePath, uploadError, !uploadError);

    if (uploadError) {
      await releaseQuotaReservation();
      console.error(JSON.stringify({ requestId, step: 'storage_upload_failed', error: uploadError.message }));
      return createErrorResponse(requestId, 500, 'storage_upload_failed', uploadError.message, origin);
    }
    
    console.log(JSON.stringify({ requestId, step: 'storage_upload_success', path: uploadResult.path }));

    // Determine verification status based on analysis
    let verificationStatus = 'unverified';
    if (analysisResult) {
      // Auto-verify if confidence is high and categories detected
      if (analysisResult.confidence >= 0.7 && analysisResult.categories?.length > 0) {
        verificationStatus = 'verified_medical';
      } else if (analysisResult.confidence >= 0.5) {
        verificationStatus = 'user_verified_medical';
      }
    }

    const documentData: any = {
      patient_id: patient.id,
      uploaded_by: user.id,
      filename: file.name,
      file_path: filePath,
      file_size: file.size,
      content_type: file.type,
      document_type: documentType,
      description: uploadData.description || null,
      tags: uploadData.tags || [],
      verification_status: verificationStatus,
      uploaded_by_user_shareable_id: null,
    };

    if (extractedText) {
      documentData.extracted_text = extractedText;
      documentData.ocr_extracted_text = extractedText; // Store in both fields for backward compatibility
      documentData.searchable_content = extractedText.toLowerCase();
      documentData.text_density_score = extractedText.split(/\s+/).length / 100; // Basic density score
    }

    if (analysisResult) {
      documentData.ai_summary = analysisResult.summary || null;
      documentData.content_keywords = analysisResult.keywords || [];
      documentData.auto_categories = analysisResult.categories || [];
      documentData.extracted_entities = analysisResult.entities || null;
      documentData.content_confidence = analysisResult.confidence || null;
      documentData.medical_specialties = analysisResult.specialties || [];
      documentData.medical_keyword_count = analysisResult.medicalKeywordCount || 0;
      
      // Add processing notes with AI details
      const noteParts = [];
      if (analysisResult.categories?.length > 0) {
        noteParts.push(`Categories: ${analysisResult.categories.join(', ')}`);
      }
      if (analysisResult.criticalAlerts?.length > 0) {
        noteParts.push(`Alerts: ${analysisResult.criticalAlerts.length} critical findings`);
      }
      if (noteParts.length > 0) {
        documentData.processing_notes = noteParts.join('. ');
      }
    }

    if (fileHash) {
      documentData.file_hash = fileHash;
      await supabase.rpc('register_file_hash', {
        hash_input: fileHash,
        filename_input: file.name,
        size_input: file.size,
        content_type_input: file.type
      });
    }

    const { data: document, error: docError } = await supabase
      .from('documents')
      .insert([documentData])
      .select()
      .single();

    logDbQuery(requestId, 'documents', 'insert', docError, document ? 1 : 0);

    if (docError) {
      console.error(JSON.stringify({ requestId, step: 'document_creation_failed', error: docError.message }));
      // Clean up uploaded file since document record creation failed
      await supabase.storage.from('medical-documents').remove([filePath]);
      logStorageOperation(requestId, 'medical-documents', 'cleanup_delete', filePath, null, true);
      await releaseQuotaReservation();
      return createErrorResponse(requestId, 500, 'document_creation_failed', docError.message, origin);
    }

    console.log(JSON.stringify({ requestId, step: 'document_created', documentId: document.id }));
    await releaseQuotaReservation();

    // Clear file buffer from memory to reduce memory usage
    fileBuffer = new Uint8Array(0);

    // Start processing after the saved record exists; this must never block the save response.
    console.log(JSON.stringify({ requestId, step: 'triggering_summary_generation' }));
    supabase.functions.invoke('generate-document-summary', {
      body: { documentId: document.id }
    }).catch((err) => {
      console.error(JSON.stringify({ requestId, step: 'summary_generation_trigger_failed', error: err.message }));
    });
    
    // Trigger patient summary update (non-blocking)
    console.log(JSON.stringify({ requestId, step: 'triggering_patient_summary' }));
    supabase.functions.invoke('generate-patient-summary', { 
      body: { patientId: patient.id } 
    }).catch((err) => {
      console.error(JSON.stringify({ requestId, step: 'patient_summary_trigger_failed', error: err.message }));
    });
    
    // Send notification (non-blocking)
    supabase.functions.invoke('notify-patient-upload', { 
      body: { documentId: document.id, patientId: patient.id, uploadedBy: user.id } 
    }).catch((err) => {
      console.error(JSON.stringify({ requestId, step: 'notification_trigger_failed', error: err.message }));
    });

    // Extract and store keywords from analysis (with error handling)
    if (analysisResult?.keywords?.length > 0 || analysisResult?.entities) {
      try {
        console.log(JSON.stringify({ requestId, step: 'extracting_keywords' }));
        const keywords = [
          ...(analysisResult.keywords || []).map((kw: string) => ({ 
            document_id: document.id, 
            keyword: kw, 
            keyword_type: 'auto_extracted' 
          }))
        ];

        // Handle entities object structure properly (strings and objects)
        if (analysisResult.entities && typeof analysisResult.entities === 'object') {
          Object.entries(analysisResult.entities).forEach(([entityType, values]: [string, any]) => {
            if (Array.isArray(values)) {
              values.forEach((value: any) => {
                // Handle string entities
                if (typeof value === 'string' && value) {
                  keywords.push({
                    document_id: document.id,
                    keyword: value,
                    entity_type: entityType,
                    keyword_type: 'entity'
                  });
                }
                // Handle object entities (medications, labResults)
                else if (typeof value === 'object' && value !== null) {
                  // Extract name for medications
                  if (value.name) {
                    keywords.push({
                      document_id: document.id,
                      keyword: value.name,
                      entity_type: entityType,
                      keyword_type: 'entity'
                    });
                  }
                  // Extract test name for lab results
                  if (value.test) {
                    keywords.push({
                      document_id: document.id,
                      keyword: value.test,
                      entity_type: entityType,
                      keyword_type: 'entity'
                    });
                  }
                }
              });
            }
          });
        }

        if (keywords.length > 0) {
          console.log(JSON.stringify({ requestId, step: 'inserting_keywords', count: keywords.length }));
          const { error: kwError } = await supabase.from('document_keywords').insert(keywords);
          logDbQuery(requestId, 'document_keywords', 'bulk_insert', kwError, keywords.length);
          
          if (kwError) {
            console.error(JSON.stringify({ requestId, step: 'keyword_insert_failed', error: kwError.message }));
          } else {
            console.log(JSON.stringify({ requestId, step: 'keywords_inserted_successfully' }));
          }
        }
      } catch (keywordError: any) {
        console.error(JSON.stringify({ requestId, step: 'keyword_processing_exception', error: keywordError.message }));
        // Don't fail the upload if keyword extraction fails
      }
    }

    const response = {
      success: true,
      documentId: document.id,
      filePath: uploadResult.path,
      extractedText: extractedText ? `${extractedText.substring(0, 200)}...` : null,
      analysisCompleted: !!analysisResult,
      skipAnalysis: !!aiVisionResult,
      requestId
    };

    logResponse(requestId, 200, response);
    return new Response(JSON.stringify(response), { status: 200, headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' } });

  } catch (error: any) {
    await releaseQuotaReservation();
    console.error(JSON.stringify({ 
      requestId, 
      uncaughtError: error.message, 
      stack: error.stack?.substring(0, 500),
      errorType: error.name 
    }));
    
    // Provide more specific error messages
    let errorMessage = error.message;
    if (error.message?.includes('memory')) {
      errorMessage = 'File too large to process. Please try a smaller file.';
    } else if (error.message?.includes('timeout')) {
      errorMessage = 'Upload timed out. Please try again.';
    }
    
    return createErrorResponse(requestId, 500, 'internal_server_error', errorMessage, origin);
  }
};

serve(handler);
