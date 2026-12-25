import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { createHmac } from "https://deno.land/std@0.160.0/node/crypto.ts";
import { z } from "npm:zod@^4.1.11";
import { matchesPaidOrderAmount, matchesPaidOrderIdentity } from "./purchase-verification.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const paymentRequestSchema = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i),
  planId: z.string().uuid(),
  billingCycle: z.enum(['monthly', 'yearly']),
});

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const parsedRequest = paymentRequestSchema.safeParse(await req.json());
    if (!parsedRequest.success) {
      return new Response(JSON.stringify({ error: 'Invalid payment verification request' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, planId, billingCycle } = parsedRequest.data;
    
    const authHeader = req.headers.get('Authorization');
    
    if (!authHeader) {
      console.error('No authorization header found');
      return new Response(
        JSON.stringify({ error: 'No authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Extract the JWT token
    const token = authHeader.replace('Bearer ', '');
    
    // Create supabase client with service role key
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    );

    // Verify the JWT token and get user
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    
    if (userError || !user) {
      console.error('Auth error:', userError);
      return new Response(
        JSON.stringify({ error: 'User not authenticated', details: userError?.message }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    // Create client for database operations
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Verify signature
    const razorpayKeySecret = Deno.env.get('RAZORPAY_KEY_SECRET');
    if (!razorpayKeySecret) {
      throw new Error('Razorpay key secret not configured');
    }
    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSignature = createHmac("sha256", razorpayKeySecret)
      .update(body)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      console.error('Payment signature verification failed');
      throw new Error('Invalid payment signature');
    }

    const razorpayKeyId = Deno.env.get('RAZORPAY_KEY_ID');
    if (!razorpayKeyId) throw new Error('Payment provider configuration unavailable');
    const orderResponse = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpay_order_id)}`, {
      headers: { Authorization: `Basic ${btoa(`${razorpayKeyId}:${razorpayKeySecret}`)}` },
    });
    if (!orderResponse.ok) {
      console.error('Could not verify payment order with provider:', orderResponse.status);
      return new Response(JSON.stringify({ error: 'Could not verify the purchased plan' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const order = await orderResponse.json();
    const orderPlanId = order.notes?.plan_id;
    const orderBillingCycle = order.notes?.billing_cycle;
    if (!matchesPaidOrderIdentity(order, {
      orderId: razorpay_order_id,
      userId: user.id,
      planId,
      billingCycle,
    })) {
      return new Response(JSON.stringify({ error: 'Payment does not match this account and plan' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: plan, error: planError } = await supabase
      .from('subscription_plans')
      .select('monthly_price, yearly_price, is_active')
      .eq('id', orderPlanId)
      .maybeSingle();
    if (planError || !plan?.is_active) {
      return new Response(JSON.stringify({ error: 'Purchased plan is unavailable' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const verifiedAmount = orderBillingCycle === 'yearly' ? plan.yearly_price : plan.monthly_price;
    if (!matchesPaidOrderAmount(order, verifiedAmount)) {
      return new Response(JSON.stringify({ error: 'Payment amount does not match the plan' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    console.log('Payment verified successfully for user:', user.id);

    // Update or create subscription
    const currentDate = new Date();
    const periodEnd = new Date(currentDate);
    if (orderBillingCycle === 'yearly') {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    } else {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    }

    const { error: upsertError } = await supabase
      .from('user_subscriptions')
      .upsert({
        user_id: user.id,
        plan_id: orderPlanId,
        billing_cycle: orderBillingCycle,
        status: 'active',
        current_period_start: currentDate.toISOString(),
        current_period_end: periodEnd.toISOString(),
      }, {
        onConflict: 'user_id'
      });

    if (upsertError) {
      console.error('Error updating subscription:', upsertError);
      throw upsertError;
    }

    // Record payment in payment_history
    const amount = orderBillingCycle === 'yearly' ? plan.yearly_price : plan.monthly_price;

    await supabase.from('payment_history').insert({
      user_id: user.id,
      amount: amount,
      currency: 'INR',
      payment_method: 'razorpay',
      status: 'succeeded',
      payment_intent_id: razorpay_payment_id,
    });

    console.log('Subscription updated successfully for user:', user.id);

    return new Response(
      JSON.stringify({ success: true, message: 'Payment verified and subscription updated' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error in verify-razorpay-payment:', error);
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
