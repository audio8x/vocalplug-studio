// Supabase Edge Function: stripe-webhook
// Verifies Stripe signature & updates profiles.plan_tier or tips.status atomically.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@16.6.0?target=deno';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', { apiVersion: '2024-06-20' });

serve(async (req) => {
  const sig = req.headers.get('stripe-signature') ?? '';
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '');
  } catch (err) {
    return new Response(`Webhook signature error: ${err}`, { status: 400 });
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const { user_id, plan_tier, recipient_id } = session.metadata ?? {};
    if (session.mode === 'subscription' && user_id && plan_tier) {
      await admin.from('profiles').update({
        plan_tier,
        stripe_customer_id: String(session.customer ?? ''),
      }).eq('id', user_id);
    }
    if (session.mode === 'payment' && user_id && recipient_id) {
      await admin.from('tips').insert({
        sender_id: user_id,
        recipient_id,
        amount_cents: session.amount_total ?? 500,
        stripe_payment_intent_id: String(session.payment_intent ?? ''),
        status: 'succeeded',
      });
    }
  }

  return new Response(JSON.stringify({ received: true }), { headers: { 'Content-Type': 'application/json' } });
});
