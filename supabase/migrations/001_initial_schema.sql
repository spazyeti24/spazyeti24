-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- profiles (auto-created on signup via trigger)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  is_pro BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- households
CREATE TABLE IF NOT EXISTS public.households (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- household_members
CREATE TABLE IF NOT EXISTS public.household_members (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,  -- nullable for pending invites
  role TEXT NOT NULL CHECK (role IN ('head','editor','viewer')) DEFAULT 'viewer',
  status TEXT NOT NULL CHECK (status IN ('active','pending','removed')) DEFAULT 'pending',
  invited_email TEXT,
  invited_by UUID REFERENCES public.profiles(id),
  joined_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE NULLS NOT DISTINCT (household_id, user_id)
);

-- boxes
CREATE TABLE IF NOT EXISTS public.boxes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  name TEXT NOT NULL,
  description TEXT,
  location TEXT,
  photo_url TEXT,
  qr_code TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- tags (global tag catalog per household)
CREATE TABLE IF NOT EXISTS public.tags (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (household_id, label)
);

-- ============================================================
-- TRIGGERS
-- ============================================================

-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', ''))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER set_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_households_updated_at BEFORE UPDATE ON public.households FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_household_members_updated_at BEFORE UPDATE ON public.household_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_boxes_updated_at BEFORE UPDATE ON public.boxes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.boxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;

-- Helper: is the calling user an active member of household?
CREATE OR REPLACE FUNCTION public.is_household_member(hh_id UUID)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.household_members
    WHERE household_id = hh_id
      AND user_id = auth.uid()
      AND status = 'active'
  );
$$;

-- Helper: is the calling user head/editor of household?
CREATE OR REPLACE FUNCTION public.is_household_editor(hh_id UUID)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.household_members
    WHERE household_id = hh_id
      AND user_id = auth.uid()
      AND status = 'active'
      AND role IN ('head', 'editor')
  );
$$;

-- profiles
CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT USING (id = auth.uid());
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (id = auth.uid());

-- households
CREATE POLICY "Members can view household" ON public.households FOR SELECT USING (public.is_household_member(id));
CREATE POLICY "Head can update household" ON public.households FOR UPDATE USING (
  EXISTS (SELECT 1 FROM public.household_members WHERE household_id = id AND user_id = auth.uid() AND role = 'head' AND status = 'active')
);
CREATE POLICY "Authenticated users can create household" ON public.households FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- household_members
CREATE POLICY "Members can view their household members" ON public.household_members FOR SELECT USING (public.is_household_member(household_id));
CREATE POLICY "Head can insert members" ON public.household_members FOR INSERT WITH CHECK (
  public.is_household_member(household_id) AND
  EXISTS (SELECT 1 FROM public.household_members WHERE household_id = household_members.household_id AND user_id = auth.uid() AND role = 'head' AND status = 'active')
  OR auth.uid() IS NOT NULL  -- allow inserting self when creating household
);
CREATE POLICY "Head can update members" ON public.household_members FOR UPDATE USING (
  EXISTS (SELECT 1 FROM public.household_members hm WHERE hm.household_id = household_members.household_id AND hm.user_id = auth.uid() AND hm.role = 'head' AND hm.status = 'active')
);
CREATE POLICY "Head can delete members" ON public.household_members FOR DELETE USING (
  EXISTS (SELECT 1 FROM public.household_members hm WHERE hm.household_id = household_members.household_id AND hm.user_id = auth.uid() AND hm.role = 'head' AND hm.status = 'active')
);

-- boxes
CREATE POLICY "Members can view boxes" ON public.boxes FOR SELECT USING (public.is_household_member(household_id));
CREATE POLICY "Editors can insert boxes" ON public.boxes FOR INSERT WITH CHECK (public.is_household_editor(household_id));
CREATE POLICY "Editors can update boxes" ON public.boxes FOR UPDATE USING (public.is_household_editor(household_id));
CREATE POLICY "Head can delete boxes" ON public.boxes FOR DELETE USING (
  EXISTS (SELECT 1 FROM public.household_members WHERE household_id = boxes.household_id AND user_id = auth.uid() AND role = 'head' AND status = 'active')
);

-- tags
CREATE POLICY "Members can view tags" ON public.tags FOR SELECT USING (public.is_household_member(household_id));
CREATE POLICY "Editors can insert tags" ON public.tags FOR INSERT WITH CHECK (public.is_household_editor(household_id));

-- ============================================================
-- STORAGE BUCKETS (run in dashboard or via storage API)
-- ============================================================
-- INSERT INTO storage.buckets (id, name, public) VALUES ('box-photos', 'box-photos', true);
-- CREATE POLICY "Editors can upload box photos" ON storage.objects FOR INSERT WITH CHECK (
--   bucket_id = 'box-photos' AND auth.uid() IS NOT NULL
-- );
-- CREATE POLICY "Anyone can view box photos" ON storage.objects FOR SELECT USING (bucket_id = 'box-photos');
