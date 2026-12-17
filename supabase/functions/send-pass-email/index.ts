import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PORTAL_URL = (Deno.env.get("PORTAL_URL") ?? "").replace(/\/+$/, "");
const FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") ?? "Hydrogen Events <onboarding@resend.dev>";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!RESEND_API_KEY) {
      return new Response(JSON.stringify({ error: "RESEND_API_KEY is not configured" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload = await req.json();
    let regId = payload?.registration_id ?? null;

    // Also support Database Webhook payload format if ever used
    if (!regId && payload?.record) {
      if (payload.record.payment_status !== "approved" || payload.old_record?.payment_status === "approved") {
        return new Response(JSON.stringify({ skipped: true }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      regId = payload.record.id;
    }

    if (!regId) {
      return new Response(JSON.stringify({ error: "registration_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: reg, error } = await supabase
      .from("registrations")
      .select("id, ticket_token, attendee_email, utr_number, payment_status, attendees(name), events(title, venue, start_time)")
      .eq("id", regId)
      .single();

    if (error || !reg?.attendee_email) {
      return new Response(JSON.stringify({ error: "Registration or attendee email not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (reg.payment_status !== "approved") {
      return new Response(JSON.stringify({ skipped: true, reason: "Payment not approved" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const eventTitle = reg.events?.title ?? "Campus Event";
    const attendeeName = reg.attendees?.name ?? "Attendee";
    const passLink = PORTAL_URL ? `${PORTAL_URL}/?pass=${encodeURIComponent(reg.id)}` : "";

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FROM_EMAIL,
        to: [reg.attendee_email],
        subject: `Your QR Pass for ${eventTitle} is Approved!`,
        html: `
          <div style="font-family: sans-serif; line-height: 1.5; color: #111827;">
            <h2>Payment Approved &mdash; ${eventTitle}</h2>
            <p>Hi ${attendeeName},</p>
            <p>Your UTR payment (${reg.utr_number ?? "Verified"}) has been approved by the organizer.</p>
            <p><strong>Ticket Token:</strong> <code>${reg.ticket_token}</code></p>
            ${passLink ? `<p><a href="${passLink}" style="display:inline-block;padding:10px 16px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Open Your QR Pass</a></p>` : ""}
            <p style="font-size:12px;color:#6b7280;">Sign in with ${reg.attendee_email} to view your QR pass(es).</p>
          </div>
        `,
      }),
    });

    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
