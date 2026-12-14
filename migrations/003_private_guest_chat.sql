CREATE TABLE IF NOT EXISTS public.guest_chat_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID REFERENCES public.properties(id) ON DELETE SET NULL,
  landlord_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  property_title VARCHAR(240) NOT NULL,
  visitor_name VARCHAR(120) NOT NULL,
  visitor_email VARCHAR(254),
  visitor_phone VARCHAR(40),
  access_token_hash CHAR(64) NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS guest_chat_rooms_landlord_updated_idx ON public.guest_chat_rooms (landlord_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS guest_chat_rooms_property_created_idx ON public.guest_chat_rooms (property_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.guest_chat_messages (
  id BIGSERIAL PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES public.guest_chat_rooms(id) ON DELETE CASCADE,
  sender_type VARCHAR(20) NOT NULL CHECK (sender_type IN ('visitor','property_partner')),
  body VARCHAR(4000) NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS guest_chat_messages_room_created_idx ON public.guest_chat_messages (room_id, created_at ASC, id ASC);
REVOKE ALL ON public.guest_chat_rooms FROM PUBLIC;
REVOKE ALL ON public.guest_chat_messages FROM PUBLIC;

ALTER TABLE public.guest_chat_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE public.guest_chat_messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.guest_chat_rooms ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
