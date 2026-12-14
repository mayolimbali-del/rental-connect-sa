# RENTAL CONNECT SA

A South African rental and accommodation marketplace for long-term rentals, weekly stays, holiday homes and guest accommodation.

## Product direction

The marketplace serves three audiences equally:

- **Tenants:** discover homes and contact property owners.
- **Landlords and property professionals:** publish and manage property listings.
- **Travellers and guests:** discover short-stay and holiday accommodation.

## Current application structure

- `server.js` — Express API, Neon PostgreSQL access, Neon Auth token verification and private object-storage signing.
- `public/index.html` — public marketplace homepage and property search.
- `public/landlord-dashboard.html` — landlord portal.
- `public/messages.html` and `public/messaging.js` — authenticated conversation inbox.
- `migrations/` — SQL changes that must be applied to the Neon database.
- `vite.config.js` — multi-page production build.

## Local development

1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env` and fill in the values from your own Neon Auth, Neon database and private object-storage settings.
3. Install dependencies with `npm install`.
4. Start the API with `npm start`, or run the Vite development server with `npm run dev`.
5. Build the production website with `npm run build`.

Never commit `.env`, access tokens, database connection strings or storage credentials.

## Database migrations

For a brand-new, empty preview database, run these scripts in order from the Neon SQL Editor:

1. `migrations/000_initial_preview_schema.sql` — creates the application tables for users, landlord profiles, properties, property media, enquiries and viewing requests. It does not copy production users or listings.
2. `migrations/001_property_messaging.sql` — creates private property-linked conversations and messages.
3. `migrations/002_availability_stay_requests.sql` — creates unavailable-date records and short-stay guest requests.
4. Confirm the tables and indexes exist before connecting the preview service.

Important: `000_initial_preview_schema.sql` is intended for a new, empty preview database. Do not run it against the live production database. The messaging migration expects the existing `public.users` and `public.properties` tables. Apply migrations only to the intended database and review the selected Neon project before running SQL.

After the migrations, test with separate preview accounts: one landlord who owns a published listing and one tenant account. Confirm that both participants can read and send messages, while a third account cannot access the conversation.

These migrations create the baseline application, messaging, availability and short-stay request tables. Stay requests are not confirmed bookings until the landlord accepts them. Payment collection and identity-verification workflows are not included.

## Messaging behaviour

- A signed-in user can start a conversation from a published property card.
- The conversation is linked to the listing and its owner.
- Only the two conversation participants can read or send messages through the API.
- Messages are plain text, limited to 4,000 characters, and the inbox refreshes periodically.
- A single conversation is reused for the same property and tenant.

This first messaging release is not yet a full real-time chat service. WebSocket delivery, push/email notifications, attachments, reporting/blocking and moderation controls remain future work.

## Quality and release process

A GitHub Actions workflow checks backend JavaScript syntax and builds the production website on pushes and pull requests. A successful build is not a substitute for testing against the actual Neon database, authentication provider and storage service.

Keep changes on a feature branch, review the pull request, apply database migrations deliberately, and only then merge and deploy to production.


## Availability and short-stay requests

- Published listings with a nightly rate can receive date-based stay requests.
- Guests must sign in only when submitting a request; public property browsing remains open.
- Check-out must be after check-in, guest counts are validated, and unavailable dates plus overlapping accepted stays are checked.
- Landlords review requests in the **Stay Bookings** dashboard section and can accept or decline them.
- A request remains pending until accepted. This release does not collect payments or guarantee a reservation before host confirmation.
- Apply migration `002_availability_stay_requests.sql` to the preview Neon database before testing these endpoints.
