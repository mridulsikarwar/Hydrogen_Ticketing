-- FESTIVE IOI 2026 - Multi-QR Checkpoints, Event Editing & Per-Event Payment Details Migration
-- Run this in Supabase SQL Editor after multi_event_migration.sql

-- 1. Add multi-QR configuration and per-event payment details to events
ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS qr_types JSONB NOT NULL DEFAULT '[{"key":"entry","label":"Entry QR"}]'::jsonb,
    ADD COLUMN IF NOT EXISTS payment_payee_name VARCHAR(120),
    ADD COLUMN IF NOT EXISTS payment_qr_url TEXT;

-- Ensure existing events have a valid non-empty qr_types array
UPDATE public.events
SET qr_types = '[{"key":"entry","label":"Entry QR"}]'::jsonb
WHERE qr_types IS NULL OR jsonb_typeof(qr_types) <> 'array' OR jsonb_array_length(qr_types) = 0;

-- 2. Upgrade attendance table to support multiple QR types per registration (unique per registration_id + qr_type)
ALTER TABLE public.attendance
    ADD COLUMN IF NOT EXISTS qr_type VARCHAR(60) NOT NULL DEFAULT 'entry';

-- Drop old single-column unique constraint on registration_id (handle default constraint name)
DO $$
DECLARE
    con_name TEXT;
BEGIN
    SELECT c.conname INTO con_name
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'attendance'
      AND c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND EXISTS (
          SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = t.oid
            AND a.attnum = c.conkey[1]
            AND a.attname = 'registration_id'
      );

    IF con_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.attendance DROP CONSTRAINT %I', con_name);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'attendance_registration_qr_type_unique'
          AND conrelid = 'public.attendance'::regclass
    ) THEN
        ALTER TABLE public.attendance
            ADD CONSTRAINT attendance_registration_qr_type_unique UNIQUE (registration_id, qr_type);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_attendance_reg_qr ON public.attendance (registration_id, qr_type);

-- 3. Enforce immutable event fields once created (entry fees & allowed member types)
CREATE OR REPLACE FUNCTION public.enforce_event_immutable_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.pw_fee IS DISTINCT FROM NEW.pw_fee
       OR OLD.guest_fee IS DISTINCT FROM NEW.guest_fee THEN
        RAISE EXCEPTION 'Entry fees cannot be edited once the event is created.';
    END IF;

    IF OLD.allow_pw_members IS DISTINCT FROM NEW.allow_pw_members
       OR OLD.allow_guests IS DISTINCT FROM NEW.allow_guests THEN
        RAISE EXCEPTION 'Allowed member settings cannot be edited once the event is created.';
    END IF;

    -- Ensure qr_types always has at least one checkpoint
    IF NEW.qr_types IS NULL OR jsonb_typeof(NEW.qr_types) <> 'array' OR jsonb_array_length(NEW.qr_types) = 0 THEN
        NEW.qr_types := OLD.qr_types;
    END IF;

    -- If payment_qr_url is provided, enforce Cloudinary HTTPS URL only
    IF NEW.payment_qr_url IS NOT NULL AND length(trim(NEW.payment_qr_url)) > 0 THEN
        IF NEW.payment_qr_url !~ '^https://res\.cloudinary\.com/' THEN
            RAISE EXCEPTION 'Payment QR must be uploaded through Cloudinary.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_event_immutable_fields ON public.events;
CREATE TRIGGER trg_enforce_event_immutable_fields
    BEFORE UPDATE ON public.events
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_event_immutable_fields();

-- Also validate Cloudinary URL on INSERT
CREATE OR REPLACE FUNCTION public.enforce_event_insert_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.qr_types IS NULL OR jsonb_typeof(NEW.qr_types) <> 'array' OR jsonb_array_length(NEW.qr_types) = 0 THEN
        NEW.qr_types := '[{"key":"entry","label":"Entry QR"}]'::jsonb;
    END IF;

    IF NEW.payment_qr_url IS NOT NULL AND length(trim(NEW.payment_qr_url)) > 0 THEN
        IF NEW.payment_qr_url !~ '^https://res\.cloudinary\.com/' THEN
            RAISE EXCEPTION 'Payment QR must be uploaded through Cloudinary.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_event_insert_rules ON public.events;
CREATE TRIGGER trg_enforce_event_insert_rules
    BEFORE INSERT ON public.events
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_event_insert_rules();

-- 4. Enforce attendance integrity at database level (approved payment + matching event)
CREATE OR REPLACE FUNCTION public.enforce_attendance_insert_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    reg RECORD;
BEGIN
    SELECT id, event_id, payment_status INTO reg
    FROM public.registrations
    WHERE id = NEW.registration_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Registration not found.';
    END IF;

    IF reg.event_id <> NEW.event_id THEN
        RAISE EXCEPTION 'Ticket does not belong to this event.';
    END IF;

    IF reg.payment_status <> 'approved' THEN
        RAISE EXCEPTION 'Cannot check in: payment status is %.', reg.payment_status;
    END IF;

    NEW.qr_type := COALESCE(NULLIF(trim(NEW.qr_type), ''), 'entry');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_attendance_insert_rules ON public.attendance;
CREATE TRIGGER trg_enforce_attendance_insert_rules
    BEFORE INSERT ON public.attendance
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_attendance_insert_rules();
