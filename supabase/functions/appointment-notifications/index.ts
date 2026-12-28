import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { z } from 'npm:zod@^4.1.11'
import { authenticateRequest, assertPatientPermission } from '../_shared/auth.ts'
import { canSendAppointmentNotification } from './authorization.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const notificationRequestSchema = z.object({
  appointmentId: z.string().uuid(),
  status: z.enum(['pending', 'confirmed', 'cancelled', 'rescheduled', 'completed']),
  updatedBy: z.string().uuid().optional(),
}).strict()

/**
 * @function serve
 * @description A Supabase Edge Function that sends notifications to family members when an appointment status is updated.
 * @param {Request} req - The incoming HTTP request.
 * @returns {Response} - A JSON response indicating the success or failure of the notification process.
 */
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const caller = await authenticateRequest(req)
  if (!caller) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  const actorId = caller.userId ?? ''
  if (!caller.isServiceRole && !actorId) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }


  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const parsedRequest = notificationRequestSchema.safeParse(await req.json())
    if (!parsedRequest.success) {
      return new Response(JSON.stringify({ error: 'Invalid notification request' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    const { appointmentId, status, updatedBy } = parsedRequest.data
    if (!caller.isServiceRole && updatedBy && updatedBy !== actorId) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Get appointment details first
    const { data: appointment, error: appointmentError } = await supabaseClient
      .from('appointments')
      .select('*')
      .eq('id', appointmentId)
      .maybeSingle();

    if (appointmentError) {
      console.error('Could not fetch appointment for notification')
      return new Response(
        JSON.stringify({ error: 'Could not process appointment notification' }),
        { status: 500, headers: corsHeaders }
      );
    }

    if (!appointment) {
      return new Response(
        JSON.stringify({ error: 'Appointment not found' }),
        { status: 404, headers: corsHeaders }
      );
    }

    if (!caller.isServiceRole) {
      const [doctorResult, rolesResult, actorResult] = await Promise.all([
        supabaseClient.from('doctors').select('user_id, hospital_affiliations').eq('id', appointment.doctor_id).maybeSingle(),
        supabaseClient.from('user_roles').select('role').eq('user_id', actorId).eq('is_active', true),
        supabaseClient.from('users').select('hospital_id').eq('id', actorId).maybeSingle(),
      ])
      if (doctorResult.error || rolesResult.error || actorResult.error) {
        return new Response(JSON.stringify({ error: 'Could not verify appointment access' }), {
          status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      const roles = new Set((rolesResult.data ?? []).map((row: any) => row.role))
      const doctor = doctorResult.data
      const isDoctor = doctor?.user_id === actorId
      const isAdmin = roles.has('admin')
      const isHospitalStaff = roles.has('hospital_staff') && Boolean(actorResult.data?.hospital_id) &&
        (doctor?.hospital_affiliations ?? []).includes(actorResult.data?.hospital_id)
      const hasAppointmentPermission = await assertPatientPermission(
        supabaseClient,
        caller,
        appointment.patient_id,
        'appointments',
      )

      if (!canSendAppointmentNotification({
        isServiceRole: false,
        hasAppointmentPermission,
        isDoctor,
        isHospitalStaff,
        isAdmin,
        status,
      })) {
        return new Response(JSON.stringify({ error: 'Forbidden' }), {
          status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      if (appointment.status !== status) {
        return new Response(JSON.stringify({ error: 'Appointment status does not match the saved record' }), {
          status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
    }

    // Get patient details separately
    const { data: patient, error: patientError} = await supabaseClient
      .from('patients')
      .select('name, shareable_id, created_by')
      .eq('id', appointment.patient_id)
      .maybeSingle();

    if (patientError) {
      console.error('Could not fetch patient for appointment notification')
    }

    // Get doctor details separately
    const { data: doctor, error: doctorError } = await supabaseClient
      .from('doctors')
      .select(`
        doctor_id,
        specialization,
        user_id,
        users(name, email)
      `)
      .eq('id', appointment.doctor_id)
      .maybeSingle();

    if (doctorError) {
      console.error('Could not fetch doctor for appointment notification')
    }

    // Construct appointment object with related data
    const appointmentWithDetails = {
      ...appointment,
      patients: patient,
      doctors: doctor
    };

    // Notify only the patient creator
    if (!patient || !patient.created_by) {
      return new Response(
        JSON.stringify({ success: false, message: 'Patient creator not found' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      );
    }

    const { data: creatorUser, error: creatorError } = await supabaseClient
      .from('users')
      .select('id, name, email')
      .eq('id', patient.created_by)
      .single();

    if (creatorError) {
      console.error('Could not fetch notification recipient')
      return new Response(
        JSON.stringify({ error: 'Database error fetching creator', details: creatorError.message }),
        { status: 500, headers: corsHeaders }
      );
    }

    const notifications = [];
    const doctorName = appointmentWithDetails.doctors?.users?.name || appointmentWithDetails.doctors?.doctor_id || 'Doctor';

    // Create notification for patient creator
    if (creatorUser) {
      notifications.push({
        user_id: creatorUser.id,
        notification_type: 'appointment_status_update',
        title: getNotificationTitle(status, doctorName),
        message: getNotificationMessage(status, appointmentWithDetails, doctorName),
        appointment_id: appointmentId,
        metadata: {
          appointment_date: appointmentWithDetails.appointment_date,
          appointment_time: appointmentWithDetails.appointment_time,
          patient_name: appointmentWithDetails.patients?.name,
          doctor_name: doctorName,
          old_status: appointmentWithDetails.status,
          new_status: status
        }
      });
    }

    // Use the unified notification creation function
    if (notifications.length > 0) {
      const results = [];
      
      for (const notification of notifications) {
        const { data: notificationId, error: notificationError } = await supabaseClient
          .rpc('create_notification', {
            target_user_id: notification.user_id,
            notification_title: notification.title,
            notification_message: notification.message,
            notification_type: notification.notification_type,
            appointment_id_param: notification.appointment_id,
            metadata_param: notification.metadata
          });

        if (notificationError) {
          console.error('Error creating notification:', notificationError);
          results.push({ error: notificationError });
        } else {
          results.push({ success: true, id: notificationId });
        }
      }
      
      const successCount = results.filter(r => r.success).length;
      const errorCount = results.filter(r => r.error).length;
      
      console.log(`Successfully created ${successCount} notifications, ${errorCount} errors`);
    } else {
      console.log('No appointment notifications were required');
    }

    return new Response(
      JSON.stringify({ 
        success: true,
        notificationsSent: notifications.length,
        message: `Sent ${notifications.length} notifications for appointment ${status}` 
      }),
      { headers: corsHeaders }
    );

  } catch (error: any) {
    console.error('Appointment notification request failed');
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: corsHeaders }
    );
  }
});

function getNotificationTitle(status: string, doctorName: string): string {
  switch (status) {
    case 'confirmed':
      return `Appointment Confirmed with Dr. ${doctorName}`;
    case 'cancelled':
      return `Appointment Cancelled with Dr. ${doctorName}`;
    case 'rescheduled':
      return `Appointment Rescheduled with Dr. ${doctorName}`;
    case 'completed':
      return `Appointment Completed with Dr. ${doctorName}`;
    default:
      return `Appointment Update with Dr. ${doctorName}`;
  }
}

function getNotificationMessage(status: string, appointment: any, doctorName: string): string {
  const date = new Date(appointment.appointment_date).toLocaleDateString();
  const time = appointment.appointment_time;
  
  switch (status) {
    case 'confirmed':
      return `Your appointment with Dr. ${doctorName} on ${date} at ${time} has been confirmed.`;
    case 'cancelled':
      return `Your appointment with Dr. ${doctorName} on ${date} at ${time} has been cancelled.`;
    case 'rescheduled':
      return `Your appointment with Dr. ${doctorName} on ${date} at ${time} has been rescheduled. Please check for new details.`;
    case 'completed':
      return `Your appointment with Dr. ${doctorName} on ${date} at ${time} has been completed.`;
    default:
      return `Your appointment with Dr. ${doctorName} on ${date} at ${time} has been updated to ${status}.`;
  }
}