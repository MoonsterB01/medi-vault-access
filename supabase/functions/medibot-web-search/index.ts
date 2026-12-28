import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { z } from "npm:zod@^4.1.11";

const requestSchema = z.object({ query: z.string().trim().min(1).max(2000) }).strict();

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const parsed = requestSchema.safeParse(await req.json());
    if (!parsed.success) {
      return new Response(
        JSON.stringify({ success: false, error: 'Enter a search question under 2,000 characters.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    const { query } = parsed.data;

    const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
    if (!LOVABLE_API_KEY) {
      console.error('LOVABLE_API_KEY not configured');
      return new Response(
        JSON.stringify({ success: false, error: 'AI service not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Use Lovable AI with a web-search oriented prompt
    const response = await fetch('https://ai.gateway.lovable.dev/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${LOVABLE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content: `You are a medical information assistant with access to current medical knowledge. 
            
Your role is to:
1. Provide accurate, up-to-date health and medical information
2. Explain medical terms and conditions in simple language
3. Discuss general health topics, symptoms, treatments, and preventive care
4. Always recommend consulting healthcare professionals for personal medical advice

Important guidelines:
- Provide factual, evidence-based information
- Use clear, accessible language
- Include relevant context and explanations
- Mention when something requires professional medical consultation
- Be helpful but never replace professional medical advice

Format your response clearly with:
- Key points highlighted
- Easy-to-understand explanations
- Relevant warnings or disclaimers when appropriate`
          },
          {
            role: 'user',
            content: query
          }
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('AI API error:', response.status, errorText);
      
      if (response.status === 429) {
        return new Response(
          JSON.stringify({ success: false, error: 'Rate limit exceeded. Please try again later.' }),
          { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      return new Response(
        JSON.stringify({ success: false, error: 'Failed to get search results' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || 'No results found.';

    console.log('Web search successful');
    return new Response(
      JSON.stringify({ 
        success: true, 
        content,
        source: 'web_search'
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Web search request failed');
    return new Response(
      JSON.stringify({ success: false, error: 'Failed to search. Please try again.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
