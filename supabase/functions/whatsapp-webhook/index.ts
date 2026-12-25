import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { parseWhatsAppLinkCode } from "./link-code.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-hub-signature-256",
};

// Compute HMAC-SHA256 of payload using key, return hex string
async function hmacSha256Hex(key: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(payload));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Constant-time hex string comparison
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}


// Helper to send WhatsApp text reply
async function sendWhatsAppReply(to: string, message: string) {
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");

  if (!phoneNumberId || !accessToken) {
    console.error("WhatsApp credentials not configured");
    return;
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: { body: message },
        }),
      }
    );

    if (!res.ok) {
      const err = await res.text();
      console.error("WhatsApp send error:", err);
    } else {
      console.log("WhatsApp reply sent to", to);
    }
  } catch (error) {
    console.error("Failed to send WhatsApp reply:", error);
  }
}

// Download media from WhatsApp
async function downloadWhatsAppMedia(mediaId: string): Promise<{ data: Uint8Array; mimeType: string } | null> {
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  if (!accessToken) return null;

  try {
    const metaRes = await fetch(
      `https://graph.facebook.com/v21.0/${mediaId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!metaRes.ok) {
      console.error("Media meta error:", metaRes.status, await metaRes.text());
      return null;
    }
    const metaData = await metaRes.json();
    console.log("Media metadata received, URL:", metaData.url ? "present" : "missing");

    const mediaRes = await fetch(metaData.url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!mediaRes.ok) {
      console.error("Media download error:", mediaRes.status);
      return null;
    }

    const data = new Uint8Array(await mediaRes.arrayBuffer());
    console.log(`Media downloaded: ${data.length} bytes, type: ${metaData.mime_type}`);
    return { data, mimeType: metaData.mime_type || "application/octet-stream" };
  } catch (error) {
    console.error("Media download error:", error);
    return null;
  }
}

// Get file extension from mime type
function getExtension(mimeType: string): string {
  const map: Record<string, string> = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  };
  return map[mimeType] || "bin";
}

// Handle link command
async function handleLinkCommand(supabaseAdmin: any, from: string, otpCode: string) {
  const { data: linkRecord, error: linkError } = await supabaseAdmin
    .from("whatsapp_links")
    .select("*")
    .eq("otp_code", otpCode)
    .eq("verified", false)
    .gte("otp_expires_at", new Date().toISOString())
    .maybeSingle();

  if (linkError || !linkRecord) {
    await sendWhatsAppReply(from, "❌ Invalid or expired OTP code. Please generate a new one from your MediVault settings.");
    return;
  }

  const { data: linkedRow, error: updateError } = await supabaseAdmin
    .from("whatsapp_links")
    .update({
      phone_number: from,
      verified: true,
      otp_code: null,
      otp_expires_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", linkRecord.id)
    .eq("otp_code", otpCode)
    .eq("verified", false)
    .gt("otp_expires_at", new Date().toISOString())
    .select("id")
    .maybeSingle();

  if (updateError || !linkedRow) {
    console.error("Link update error:", updateError);
    await sendWhatsAppReply(from, "❌ Failed to link account. Please try again.");
  } else {
    await sendWhatsAppReply(from, "✅ Your WhatsApp is now linked to your MediVault account! You can now:\n\n📄 Send medical files to upload them\n💬 Ask questions about your health records\n\nTry sending a medical report!");
  }
}

// Look up linked user and patient
async function lookupUser(supabaseAdmin: any, from: string): Promise<{ userId: string; patientId: string } | null> {
  const { data: link } = await supabaseAdmin
    .from("whatsapp_links")
    .select("user_id")
    .eq("phone_number", from)
    .eq("verified", true)
    .maybeSingle();

  if (!link) return null;

  const { data: patient } = await supabaseAdmin
    .from("patients")
    .select("id")
    .eq("created_by", link.user_id)
    .maybeSingle();

  if (!patient) return null;

  return { userId: link.user_id, patientId: patient.id };
}

// Handle text messages (chat with MediBot)
async function handleTextMessage(supabaseAdmin: any, from: string, text: string) {
  const user = await lookupUser(supabaseAdmin, from);
  if (!user) {
    await sendWhatsAppReply(from, "👋 Welcome to MediBot!\n\nTo get started, link your MediVault account:\n1. Go to Settings in MediVault\n2. Find \"WhatsApp Integration\"\n3. Enter your phone number and get an OTP\n4. Send: link YOUR_OTP here\n\nExample: link 1234567890");
    return;
  }

  try {
    console.log(`[CHAT] Processing message from ${from}: "${text.substring(0, 50)}..."`);

    // Build context - fetch patient data
    const [patientData, documentsData, diagnosesData, medicationsData, labsData] = await Promise.all([
      supabaseAdmin.from("patients").select("*").eq("id", user.patientId).single(),
      supabaseAdmin.from("documents").select("id, filename, ai_summary, extracted_text, uploaded_at").eq("patient_id", user.patientId).order("uploaded_at", { ascending: false }).limit(10),
      supabaseAdmin.from("diagnoses").select("*").eq("patient_id", user.patientId).eq("hidden_by_user", false),
      supabaseAdmin.from("medications").select("*").eq("patient_id", user.patientId).eq("hidden_by_user", false),
      supabaseAdmin.from("labs").select("*").eq("patient_id", user.patientId).order("date", { ascending: false }).limit(20),
    ]);

    const patient = patientData.data;
    const documents = documentsData.data || [];
    const diagnoses = diagnosesData.data || [];
    const medications = medicationsData.data || [];
    const labs = labsData.data || [];

    let medicalContext = `PATIENT: ${patient?.name || "Unknown"}, Age: ${patient?.dob ? new Date().getFullYear() - new Date(patient.dob).getFullYear() : "?"}, Gender: ${patient?.gender || "?"}, Blood Group: ${patient?.blood_group || "?"}\n`;

    if (documents.length > 0) {
      medicalContext += `\nDOCUMENTS (${documents.length}):\n`;
      documents.forEach((doc: any, idx: number) => {
        medicalContext += `${idx + 1}. ${doc.filename} (${new Date(doc.uploaded_at).toLocaleDateString()})\n`;
        if (doc.ai_summary) medicalContext += `   Summary: ${doc.ai_summary.substring(0, 300)}\n`;
        if (!doc.ai_summary && doc.extracted_text) medicalContext += `   Text: ${doc.extracted_text.substring(0, 300)}\n`;
      });
    }

    if (diagnoses.length > 0) {
      medicalContext += `\nDIAGNOSES: ${diagnoses.map((d: any) => d.name).join(", ")}\n`;
    }

    if (medications.length > 0) {
      medicalContext += `\nMEDICATIONS: ${medications.map((m: any) => `${m.name} ${m.dose || ""}`).join(", ")}\n`;
    }

    if (labs.length > 0) {
      medicalContext += `\nRECENT LABS:\n`;
      labs.slice(0, 10).forEach((lab: any) => {
        medicalContext += `- ${lab.test_name}: ${lab.value} (${lab.date || "no date"})\n`;
      });
    }

    console.log(`[CHAT] Medical context built: ${medicalContext.length} chars`);

    const lovableApiKey = Deno.env.get("LOVABLE_API_KEY");
    if (!lovableApiKey) {
      await sendWhatsAppReply(from, "🤖 AI service is not configured. Please try again later.");
      return;
    }

    const response = await fetch(
      "https://ai.gateway.lovable.dev/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${lovableApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          messages: [
            {
              role: "system",
              content: `You are MediBot, a helpful AI health assistant on WhatsApp. You have access to the patient's medical records.

${medicalContext}

GUIDELINES:
- Be empathetic, clear, and concise (WhatsApp messages should be readable)
- Reference specific documents/tests when answering
- Use simple language patients can understand
- ALWAYS remind that you're an AI and cannot replace professional medical advice
- For urgent symptoms, advise seeking emergency care
- Use emojis sparingly for readability
- Keep response under 500 words`,
            },
            {
              role: "user",
              content: text,
            },
          ],
          stream: false,
        }),
      }
    );

    if (response.ok) {
      const data = await response.json();
      const reply = data.choices?.[0]?.message?.content || "I couldn't process that request.";
      console.log(`[CHAT] AI reply generated: ${reply.length} chars`);
      await sendWhatsAppReply(from, reply.substring(0, 4000));
    } else {
      const errText = await response.text();
      console.error("[CHAT] AI error:", response.status, errText);
      if (response.status === 429) {
        await sendWhatsAppReply(from, "🤖 I'm receiving too many requests right now. Please try again in a minute.");
      } else {
        await sendWhatsAppReply(from, "🤖 I'm having trouble right now. Please try again later.");
      }
    }
  } catch (err) {
    console.error("[CHAT] MediBot error:", err);
    await sendWhatsAppReply(from, "🤖 I'm having trouble right now. Please try again later.");
  }
}

// Handle media messages (document upload + delegate processing)
async function handleMediaMessage(supabaseAdmin: any, from: string, message: any, msgType: string) {
  const mediaInfo = message[msgType];
  const mediaId = mediaInfo?.id;
  const caption = mediaInfo?.caption || "";
  const fileName = mediaInfo?.filename || `whatsapp-upload-${Date.now()}`;

  if (!mediaId) {
    await sendWhatsAppReply(from, "⚠️ Could not process this file. Please try again.");
    return;
  }

  const user = await lookupUser(supabaseAdmin, from);
  if (!user) {
    await sendWhatsAppReply(from, "👋 Please link your MediVault account first! Go to Settings → WhatsApp Integration in MediVault.");
    return;
  }

  // Send acknowledgment
  await sendWhatsAppReply(from, "📥 Report received. Processing and analyzing your document...");

  // Download media
  const media = await downloadWhatsAppMedia(mediaId);
  if (!media) {
    await sendWhatsAppReply(from, "❌ Failed to download the file. Please try sending again.");
    return;
  }

  const ext = getExtension(media.mimeType);
  // Deduplication: check if a document with same filename and file_size already exists for this patient
  const finalFilename = fileName.includes(".") ? fileName : `${fileName}.${ext}`;
  const { data: existingDoc } = await supabaseAdmin
    .from("documents")
    .select("id")
    .eq("patient_id", user.patientId)
    .eq("filename", finalFilename)
    .eq("file_size", media.data.length)
    .maybeSingle();

  if (existingDoc) {
    console.log(`[DEDUP] Duplicate detected: ${finalFilename} (${media.data.length} bytes). Skipping.`);
    await sendWhatsAppReply(from, "ℹ️ This document has already been uploaded to your MediVault account. No duplicate was created.");
    return;
  }

  const reservationId = crypto.randomUUID();
  const { data: quotaReserved, error: quotaError } = await supabaseAdmin.rpc("reserve_document_upload", {
    p_user_id: user.userId,
    p_reservation_id: reservationId,
  });
  if (quotaError || quotaReserved !== true) {
    console.error("WhatsApp upload quota could not be reserved", quotaError?.code);
    await sendWhatsAppReply(from, quotaError
      ? "⚠️ I couldn't check your plan limit. Please try again from MediVault."
      : "⚠️ Your plan's report limit has been reached. Please upgrade your plan before adding more reports.");
    return;
  }

  const releaseQuota = async () => {
    const { error } = await supabaseAdmin.rpc("release_document_upload", {
      p_user_id: user.userId,
      p_reservation_id: reservationId,
    });
    if (error) console.error("WhatsApp upload reservation will expire automatically", error.code);
  };

  const storagePath = `${user.patientId}/whatsapp-${Date.now()}.${ext}`;
  const { error: uploadError } = await supabaseAdmin.storage
    .from("medical-documents")
    .upload(storagePath, media.data, {
      contentType: media.mimeType,
      upsert: false,
    });

  if (uploadError) {
    await releaseQuota();
    console.error("Storage upload error:", uploadError);
    await sendWhatsAppReply(from, "❌ Failed to save the file. Please try again.");
    return;
  }

  console.log(`File uploaded to storage: ${storagePath}`);

  // Create document record
  const { data: doc, error: docError } = await supabaseAdmin
    .from("documents")
    .insert({
      patient_id: user.patientId,
      uploaded_by: user.userId,
      filename: finalFilename,
      file_path: storagePath,
      content_type: media.mimeType,
      file_size: media.data.length,
      description: caption || "Uploaded via WhatsApp",
      verification_status: "unverified",
    })
    .select("id")
    .single();

  if (docError) {
    console.error("Document insert error:", docError);
    await supabaseAdmin.storage.from("medical-documents").remove([storagePath]);
    await releaseQuota();
    await sendWhatsAppReply(from, "❌ Failed to save document record. Please try again.");
    return;
  }

  console.log(`Document record created: ${doc.id}`);
  await releaseQuota();

  // DELEGATE processing to generate-document-summary (separate edge function)
  // This avoids memory limits since the webhook doesn't need to hold the file + base64
  try {
    console.log(`[DELEGATE] Invoking generate-document-summary for doc ${doc.id}`);
    const processRes = await fetch(
      `${Deno.env.get("SUPABASE_URL")}/functions/v1/generate-document-summary`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
        },
        body: JSON.stringify({
          documentId: doc.id,
          whatsappNumber: from,
        }),
      }
    );

    if (!processRes.ok) {
      const errText = await processRes.text();
      console.error(`[DELEGATE] Processing failed: ${processRes.status}`, errText);
      await sendWhatsAppReply(from, "✅ Document saved! Analysis is taking longer than expected. Check your MediVault dashboard for updates.");
    } else {
      await processRes.text(); // consume body
      console.log(`[DELEGATE] Processing completed for doc ${doc.id}`);
    }
  } catch (err) {
    console.error(`[DELEGATE] Error invoking processing:`, err);
    await sendWhatsAppReply(from, "✅ Document saved! Analysis will be available shortly in your MediVault dashboard.");
  }
}

// ========== Main Handler ==========
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const url = new URL(req.url);

  // ========== GET: Webhook Verification ==========
  if (req.method === "GET") {
    const verifyToken = Deno.env.get("WHATSAPP_VERIFY_TOKEN");
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    if (mode === "subscribe" && token === verifyToken) {
      console.log("Webhook verified");
      return new Response(challenge, { status: 200, headers: corsHeaders });
    }
    return new Response("Forbidden", { status: 403, headers: corsHeaders });
  }

  // ========== POST: Incoming Messages ==========
  if (req.method === "POST") {
    try {
      // Read raw body for HMAC verification
      const rawBody = await req.text();

      // Verify Meta's X-Hub-Signature-256 if app secret configured
      const appSecret = Deno.env.get("WHATSAPP_APP_SECRET");
      if (appSecret) {
        const sigHeader = req.headers.get("x-hub-signature-256") || "";
        const expectedHex = await hmacSha256Hex(appSecret, rawBody);
        const provided = sigHeader.startsWith("sha256=") ? sigHeader.slice(7) : "";
        if (!provided || !timingSafeEqualHex(provided, expectedHex)) {
          console.warn("[WEBHOOK] Invalid X-Hub-Signature-256");
          return new Response("Forbidden", { status: 403, headers: corsHeaders });
        }
      } else {
        console.warn("[WEBHOOK] WHATSAPP_APP_SECRET not set — skipping signature verification. Set this secret to harden the webhook.");
      }

      const body = JSON.parse(rawBody);

      const entry = body?.entry?.[0];
      const changes = entry?.changes?.[0];
      const value = changes?.value;
      const messages = value?.messages;

      if (!messages || messages.length === 0) {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const supabaseAdmin = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
      );

      for (const message of messages) {
        const from = message.from;
        const msgType = message.type;

        console.log(`[WEBHOOK] Message from ${from}, type: ${msgType}`);

        if (msgType === "text") {
          const text = message.text?.body?.trim() || "";
          const linkCode = parseWhatsAppLinkCode(text);
          if (linkCode) {
            await handleLinkCommand(supabaseAdmin, from, linkCode);
            continue;
          }
          await handleTextMessage(supabaseAdmin, from, text);
          continue;
        }

        if (["image", "document"].includes(msgType)) {
          await handleMediaMessage(supabaseAdmin, from, message, msgType);
          continue;
        }

        await sendWhatsAppReply(from, "⚠️ I can only process text messages and files (images, PDFs, documents). Please send a supported file type.");
      }

      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } catch (error) {
      console.error("Webhook error:", error);
      return new Response(JSON.stringify({ error: "Internal error" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  }

  return new Response("Method not allowed", { status: 405, headers: corsHeaders });
});
