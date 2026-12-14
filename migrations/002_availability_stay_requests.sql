-- RENTAL CONNECT SA: availability and short-stay booking requests.
-- Apply to the PREVIEW Neon database after migrations 000 and 001.
CREATE TABLE IF NOT EXISTS public.property_unavailable_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  unavailable_on DATE NOT NULL,
  note VARCHAR(240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(property_id, unavailable_on)
);
CREATE INDEX IF NOT EXISTS property_unavailable_dates_property_date_idx
  ON public.property_unavailable_dates(property_id, unavailable_on);

CREATE TABLE IF NOT EXISTS public.stay_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  guest_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  guests INTEGER NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 50),
  message VARCHAR(2000),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','declined','cancelled','completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS stay_requests_property_dates_idx
  ON public.stay_requests(property_id, check_in, check_out, status);
CREATE INDEX IF NOT EXISTS stay_requests_guest_created_idx
  ON public.stay_requests(guest_id, created_at DESC);
