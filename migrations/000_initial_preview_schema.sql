-- RENTAL CONNECT SA: clean baseline schema for a new preview database.
-- Apply this BEFORE 001_property_messaging.sql.
-- This creates application tables only; Neon Auth keeps its own data in neon_auth.
-- Safe to re-run: tables and indexes are created only when absent.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id TEXT NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
  phone VARCHAR(30),
  role VARCHAR(20) NOT NULL DEFAULT 'tenant'
    CHECK (role IN ('tenant', 'landlord', 'agent', 'admin')),
  account_status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (account_status IN ('active', 'suspended', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.landlord_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE
    REFERENCES public.users(id) ON DELETE CASCADE,
  account_type VARCHAR(20) NOT NULL DEFAULT 'individual'
    CHECK (account_type IN ('individual', 'agency')),
  business_name VARCHAR(150),
  verification_status VARCHAR(20) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected')),
  profile_photo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id UUID NOT NULL
    REFERENCES public.users(id) ON DELETE NO ACTION,
  title VARCHAR(180) NOT NULL,
  description TEXT,
  property_type VARCHAR(80) NOT NULL,
  monthly_rent NUMERIC(12,2),
  weekly_rate NUMERIC(12,2),
  nightly_rate NUMERIC(12,2),
  deposit NUMERIC(12,2) NOT NULL DEFAULT 0,
  bedrooms INTEGER NOT NULL DEFAULT 0 CHECK (bedrooms >= 0),
  bathrooms INTEGER NOT NULL DEFAULT 0 CHECK (bathrooms >= 0),
  parking_spaces INTEGER NOT NULL DEFAULT 0 CHECK (parking_spaces >= 0),
  street_address TEXT NOT NULL,
  suburb VARCHAR(120),
  city VARCHAR(120) NOT NULL,
  province VARCHAR(120) NOT NULL,
  postal_code VARCHAR(20),
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  listing_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (listing_status IN ('draft', 'pending', 'published', 'rented', 'rejected', 'removed')),
  parking_type VARCHAR(100),
  parking_description TEXT,
  meal_options TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  max_guests INTEGER CHECK (max_guests IS NULL OR max_guests >= 1),
  furnished BOOLEAN,
  pets_allowed BOOLEAN,
  available_from DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT properties_one_rate_period
    CHECK (num_nonnulls(monthly_rent, weekly_rate, nightly_rate) <= 1),
  CONSTRAINT properties_nonnegative_prices
    CHECK (
      (monthly_rent IS NULL OR monthly_rent > 0) AND
      (weekly_rate IS NULL OR weekly_rate > 0) AND
      (nightly_rate IS NULL OR nightly_rate > 0) AND
      deposit >= 0
    ),
  CONSTRAINT properties_valid_coordinates
    CHECK (
      (latitude IS NULL OR latitude BETWEEN -90 AND 90) AND
      (longitude IS NULL OR longitude BETWEEN -180 AND 180)
    )
);

CREATE TABLE IF NOT EXISTS public.property_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL
    REFERENCES public.properties(id) ON DELETE CASCADE,
  media_url TEXT NOT NULL,
  media_type VARCHAR(20) NOT NULL
    CHECK (media_type IN ('image', 'parking')),
  display_order INTEGER NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL
    REFERENCES public.properties(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL
    REFERENCES public.users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'replied', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.viewing_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL
    REFERENCES public.properties(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL
    REFERENCES public.users(id) ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL,
  message TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS users_role_status_idx
  ON public.users(role, account_status);
CREATE INDEX IF NOT EXISTS properties_landlord_created_idx
  ON public.properties(landlord_id, created_at DESC);
CREATE INDEX IF NOT EXISTS properties_public_search_idx
  ON public.properties(listing_status, city, property_type, created_at DESC);
CREATE INDEX IF NOT EXISTS property_media_property_order_idx
  ON public.property_media(property_id, media_type, display_order, created_at);
CREATE INDEX IF NOT EXISTS enquiries_property_created_idx
  ON public.enquiries(property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS enquiries_tenant_created_idx
  ON public.enquiries(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS viewing_requests_property_date_idx
  ON public.viewing_requests(property_id, requested_at, created_at DESC);
CREATE INDEX IF NOT EXISTS viewing_requests_tenant_created_idx
  ON public.viewing_requests(tenant_id, created_at DESC);
