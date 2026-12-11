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

## Database migration: property messaging

Before enabling messaging in a deployed environment:

1. Open the Neon SQL Editor for the correct RENTAL CONNECT SA database.
2. Review and run `migrations/001_property_messaging.sql`.
3. Confirm the `conversations` and `messages` tables and indexes were created successfully.
4. Deploy the matching application branch.
5. Test with two separate accounts: one landlord who owns a published listing and one tenant account.
6. Confirm that each participant can read and send messages, while a third account cannot access the conversation.

The migration preserves existing users and property listings. It creates the message tables and indexes only. It does not create payment, booking or identity-verification workflows.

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
