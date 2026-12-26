# VocalPlug Studio — Music & Social Platform

A mobile-first underground recording studio, collaboration workspace, music discovery platform, social feed, vertical video explorer, and real-time messaging app built with **React**, **TypeScript**, **Vite**, **Supabase (PostgreSQL + Auth + Storage + Realtime + RLS)**, **Web Audio API**, **AudioWorklet**, and **PWA**.

## Aesthetic Palette
- **Primary Neon Green:** `#39FF88`
- **Secondary Hot Pink:** `#FF4FA3`
- **Main Background:** `#101012` / `#09090B`
- **Secondary Surface:** `#1C1C21`
- **Primary Text:** `#FFFFFF`

## Features Implemented
1. **Authentication & Accounts**: Email/password signup/signin, Google & Apple OAuth (via Supabase), password recovery, unique `@username`, display name, `artist` / `producer` / `listener` types, public/private toggle, account deletion. Uses real Web Crypto `PBKDF2` hashing + `IndexedDB` in Local Workspace Mode when Supabase env vars are not yet set — **zero fake accounts or simulated stats**.
2. **Recording Studio & DSP**:
   - Real-time `AudioWorkletProcessor` (`public/worklets/pitch-shift-processor.js`) with autocorrelation pitch tracking, dual-window pitch shifting, all **12 musical keys × major/minor**, adjustable strength & retune speed, formant bias, and RMS noise gate.
   - Full vocal DSP chain: HPF, 3-band EQ, De-Esser, Compressor, WaveShaper Saturation, Stereo Delay, Algorithmic Convolver Reverb, Limiter.
   - All **12 built-in vocal presets**: *Heavy Auto-Tune, Melodic Rap, Underground Rap, Rage Vocals, Studio Clean, R&B Vocals, Dark Vocals, Dreamy Vocals, Deep Vocals, Hyperpop Vocals, Headphone Studio, Professional Mastering*.
   - Beat import (`MP3`, `WAV`, `M4A`) with **Krumhansl-Schmuckler chromagram key detection** and BPM detection.
   - Wired headphone mic optimization, low-latency direct monitor toggle, multitrack recording, editable waveform trim (`IN`/`OUT`), independent Beat & Vocal bus faders, save/reopen/duplicate/delete projects.
   - Real **24-bit WAV** and **192 kbps MP3** (`@breezystack/lamejs`) offline mixdown export + one-click publish to Music Explore.
3. **Collaboration (BandLab-style)**: Invite collaborators by `@username` with roles (`editor` / `vocalist` / `viewer`), accept/decline invites, timestamped track comments, public open-verse challenges, version history snapshots, shared credits on release.
4. **Explore (Music & Social Tabs)**:
   - **Music**: Trending, New Releases, Open-Verse Challenges, Genre filter, Search, Personal Playlists, persistent bottom mini-player, likes, reposts, share links, and "Use Sound" into Studio.
   - **Social**: For You / Following vertical swipe videos, Photo Discovery Grid, trending `#hashtags`, search.
5. **Social Home Feed & 24h Stories**: Photo/carousel/video composer, hashtags & mentions, attached original music playback, like/comment/repost/save/pin, and auto-expiring 24-hour stories.
6. **Direct Messaging & Notifications**: DMs, group conversations, message requests, song/project attachments, read receipts, notifications tab, block & report.
7. **Artist Profiles, Creator Dashboard & Monetization**: Daily/weekly/monthly real event analytics, Stripe Checkout & webhook Edge Functions (`supabase/functions/`), Beat Marketplace listings, Studio plans, privacy, moderation & copyright reporting.
8. **Installable PWA**: `manifest.webmanifest`, offline Service Worker (`sw.js`), vector icons, and mobile bottom nav (`Home · Explore · glowing Studio · Inbox · Profile`).

## Local Development

```bash
npm install
npm run dev      # Start Vite dev server
npm test         # Run Vitest DSP unit tests
npm run build    # TypeScript check + production build
```

## Connecting Supabase (Multi-User Cloud Mode)

1. Create a Supabase project at https://supabase.com.
2. Run **`supabase/schema.sql`** in the Supabase SQL Editor (creates all tables, indexes, triggers, RPCs, RLS policies, Realtime publications, and storage buckets).
3. Copy `.env.example` to `.env` and fill in:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```
4. In **Authentication → Providers**, enable **Email**, **Google**, and **Apple** OAuth.
5. *(Optional Stripe)* Deploy Edge Functions:
   ```bash
   supabase secrets set STRIPE_SECRET_KEY=sk_... STRIPE_WEBHOOK_SECRET=whsec_... APP_URL=https://your-app.vercel.app
   supabase functions deploy stripe-checkout
   supabase functions deploy stripe-webhook
   ```

## Deployment (Vercel / Netlify)
- Build command: `npm run build`
- Output directory: `dist`
- Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in environment settings.
