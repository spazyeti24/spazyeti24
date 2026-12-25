# StashTag

Organize your storage with QR codes. Create boxes, attach QR labels, scan to find anything.

## Setup

### 1. Supabase
1. Create a project at https://supabase.com
2. Run `supabase/migrations/001_initial_schema.sql` in the SQL editor
3. Create a storage bucket called `box-photos` (public) in Storage → Buckets

### 2. Environment
```
cp .env.example .env
# Fill in your Supabase URL and anon key
```

### 3. Install & run
```
npm install
npx expo start
```
Scan the QR with **Expo Go** on your phone.

## Features
- QR code scanning and generation
- Searchable box inventory with tags and locations
- Household sharing with roles (head / editor / viewer)
- Offline support — changes sync when reconnected
- Print or share 2"×2" QR labels as PDF
